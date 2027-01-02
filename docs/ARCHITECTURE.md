# e-partitura — Arquitetura do Sistema

Este documento descreve a arquitetura técnica do **e-partitura**, detalhando a organização em monorepo, os contratos entre pacotes, os fluxos de dados (DSL → Validação → Renderização / Áudio), o sistema de temas baseado em *Design Tokens*, o mecanismo de *hot-reload* local e os pontos de extensão.

---

## 1. Princípios Arquiteturais

1. **Núcleo Musical Puro e Determinístico (`@epart/core`):**
   Toda a lógica de parsing da DSL, teoria musical, mapeamento físico do braço, geração de *voicings*, validação ergonômica, padrões rítmicos e importação (Cifras / MIDI) reside em um pacote TypeScript puro, sem dependência de DOM, React ou Web Audio. O mesmo código executa tanto no Node.js (CLI e plugin Vite) quanto no navegador (`@epart/web`).
2. **Altura Real (*Concert Pitch*) como Fonte Única de Verdade:**
   Internamente e na DSL `.epart.yaml`, toda nota é armazenada em sua altura sonora real (`B0 = MIDI 23`, `E1 = MIDI 28`, `A1 = MIDI 33`, `D2 = MIDI 38`, `G2 = MIDI 43`). A transposição de `+1 oitava` (`8vb`) para a clave de fá existe apenas na camada de exibição (`displayPitch` / `ScoreView`), garantindo coerência 1:1 entre MIDI, áudio, braço físico e validador.
3. **Ciclo Fechado Agente-First:**
   Agentes de IA consultam guias curtos em `knowledge/`, escrevem `.epart.yaml` em `data/studies/` e executam `epart validate` (com saída textual ou JSON estruturado) até zerar erros bloqueantes. O estúdio web observa a pasta `data/studies/` e reflete as alterações imediatamente via HMR.
4. **Zero Cores *Hardcoded* (Design Tokens Tipados):**
   Toda a estética — interface CSS, SVG do braço e elementos SVG desenhados pelo VexFlow — consome um único objeto tipado `ThemeTokens` sincronizado com variáveis CSS (`--epart-*`).
5. **Áudio Resiliente e Sincronizado:**
   O agendamento sonoro usa o relógio de hardware do `AudioContext` com janela de *lookahead* (`140ms`), desacoplado do loop visual de 60fps (`requestAnimationFrame`). Os timbres SoundFont (`smplr`) carregam sob demanda e degradam automaticamente para um sintetizador Web Audio embutido quando offline.

---

## 2. Visão Geral do Monorepo

O projeto utiliza **npm workspaces** com TypeScript compartilhado (`tsconfig.base.json`).

```mermaid
flowchart TD
    subgraph Knowledge["Base de Conhecimento & Estudos"]
        KB["knowledge/**/*.md"]
        Studies["data/studies/*.epart.yaml"]
    end

    subgraph Core["packages/core (@epart/core)"]
        Types["types.ts & instruments.ts"]
        Tokens["token-parser.ts"]
        Harmony["harmony.ts (tonal)"]
        Parser["parser.ts (yaml + zod)"]
        Validator["validator.ts"]
        Patterns["backing-patterns.ts"]
        Importers["importers/ (chords, presets, midi)"]
    end

    subgraph CLI["packages/cli (@epart/cli)"]
        Bin["epart CLI (commander)"]
    end

    subgraph Web["apps/web (@epart/web)"]
        VitePlugin["vite-plugin-studies.ts (Watcher + API)"]
        Theme["theme/ (Design Tokens + Provider)"]
        UI["React Studio (App, ScoreView, FretboardView, LiveLab)"]
        Audio["AudioEngine.ts (Web Audio + smplr + Synth)"]
    end

    KB -. "Contexto sob demanda" .-> Bin
    Studies <--> VitePlugin
    Studies <--> Bin
    Bin --> Core
    VitePlugin --> Validator
    UI --> Core
    UI --> Theme
    UI --> Audio
    Audio --> Patterns
```

### Grafo de Dependências entre Workspaces

| Pacote | Tipo | Dependências internas | Dependências principais |
| --- | --- | --- | --- |
| `@epart/core` | Biblioteca ESM | — | `yaml`, `zod`, `tonal`, `@tonejs/midi` |
| `@epart/cli` | Binário Node (`epart`) | `@epart/core` | `commander` |
| `@epart/web` | SPA React + Vite | `@epart/core` | `react`, `react-dom`, `vexflow`, `smplr`, `vite` |

---

## 3. Camada de Domínio — `@epart/core`

Localização: `packages/core/src/`

### 3.1. Pipeline de Parsing e Validação

Quando um texto `.epart.yaml` entra em `validateEpartYaml(rawYaml)` (em `validator.ts`), ele percorre um pipeline determinístico de 5 estágios:

```mermaid
flowchart LR
    Raw["YAML bruto (.epart.yaml)"] --> YamlParse["yaml.parseDocument() + mapa de linhas"]
    YamlParse --> Zod["Schema Zod (parser.ts)"]
    Zod --> Tokenize["token-parser.ts (carry-over, pitch/pos)"]
    Tokenize --> Theory["harmony.ts (acordes, escalas, graus, voicings, braço)"]
    Theory --> Checks["validator.ts (ritmo, física, ergonomia)"]
    Checks --> Out["ValidationResult { valid, document, errors, warnings }"]
```

### 3.2. Responsabilidade de Cada Módulo

- **`types.ts`**
  Define todo o modelo de domínio imutável: `InstrumentId`, `InstrumentProfile`, `ParsedToken`, `ResolvedNoteEvent`, `ChordSegment`, `FretboardHighlight`, `ResolvedMeasure`, `EpartDocument`, `ValidationIssue`, `ValidationResult`, `BackingStyle`, `CompInstrument` e eventos de acompanhamento (`DrumHitEvent`, `CompChordEvent`).
- **`instruments.ts`**
  Define os perfis físicos de `bass_5_beadg` (`B0–G2`, 24 casas, `displayOctaveShift: +1`) e `bass_4_eadg` (`E1–G2`, 24 casas), da guitarra, do violão e do piano (`strings` vazio, `clef: 'grand'`). Fornece funções puras de conversão e ergonomia:
  - `fretToMidi`, `midiToPitch`, `pitchToMidi`, `toDisplayPitch`
  - `findPositionsForPitch` (todas as casas equivalentes no braço)
  - `suggestPosition` (escolhe automaticamente a posição mais próxima da casa âncora atual quando o token omite `@corda+casa`)
  - `suggestChordPositions` (acomoda um acorde com uma nota por corda, o mais compacto possível)
  - `eventTones` (todas as notas de um evento; use-a em vez de ler só `event.pitch`).
- **`token-parser.ts`**
  Implementa o lexer/parser da gramática compacta:
  `[PITCH | @STRING+FRET][/DUR[.]][@STRING+FRET][:FINGER][[TECH]][_]`
  Mantém estado de *carry-over* de duração dentro do compasso, suporta tercinas (`t`), pontuações (`.`), pausas (`r`), *ghost notes* (`x`) e ligaduras (`_`). Acordes unem notas com `+`: a primeira é o próprio evento e as demais ficam em `chordNotes`.
- **`chord-position.ts`**, **`chord-swap.ts`**, **`chord-substitutes.ts`** e **`chord-change.ts`**
  - Posição dos acordes da cama (fundamental e inversões, com `backing.voicing`), troca de um acorde sem mudar os outros (`comparedTo` leva o original ao baixo-guia), sugestões de substitutos (outros graus, outra cor e outro baixo) e as notas que mudam de um acorde para o outro.
- **`harmony.ts`**
  Integra a biblioteca `tonal` para:
  - `parseChordSpecs` / `resolveChord` / `resolveScale` (incluindo múltiplos acordes com duração explícita por compasso como `"Dm7(2) G7(2)"`).
  - `classifyNoteRole` — classifica cada nota executada em `root | third | fifth | seventh | scale | outside` e retorna o rótulo de intervalo (`R`, `b3`, `3`, `5`, `b7`, `7`, etc.).
  - `buildFretboardMap` — gera o conjunto de `FretboardHighlight` sobre todas as cordas e casas do instrumento ativo para o acorde/escala vigente.
  - `generateCompVoicing` — calcula *voicings* polifônicos de acompanhamento dentro da região `C3–G4` (`MIDI 48–67`) com *voice leading* mínimo em relação ao acorde anterior, evitando mascaramento de frequências graves do baixo. São até quatro notas: nos acordes maiores saem a 5ª justa e a tônica, para que a 3ª, a 7ª e as tensões escritas soem.
  - `analyzeProgression` dá a função de cada acorde olhando os dois seguintes: II cadencial secundário, dominantes secundárias, auxiliares, estendidas e deceptivas, substitutos tritonais e tipos de diminuto.
  - `findLocalTonics` marca os acordes de fora do tom que chegam pelo próprio II–V e soam como tônica passageira.
  - `transposeProgressionToKey` leva uma cifra a outro tom e escreve cada acorde pelo grau: o subV7 é bII em todos eles.
  - `normalizeChordSymbol` aceita também a cifra brasileira (`C7M`, `Cº`, `C7/4`, `G7(b9/b13)`).
- **`chord-scales.ts`**
  - `inferProgressionScales` escolhe a escala de cada acorde pelo tom, pelas tensões escritas e, nas dominantes, pelo acorde em que resolvem.
- **`parser.ts`**
  Valida a estrutura YAML com `zod`, extrai números de linha via AST do pacote `yaml` para diagnósticos precisos e resolve cada compasso em `ResolvedMeasure` (com tempos absolutos em *quarter beats*, acordes segmentados, eventos resolvidos e *voicings*).
- **`validator.ts`**
  Combina os erros estruturais do parser com validações musicais/físicas e heurísticas ergonômicas:
  - **Erros (`severity: 'error'`):** `YAML_SYNTAX`, `SCHEMA_ERROR`, `TOKEN_SYNTAX`, `INVALID_CHORD`, `INVALID_SCALE`, `INVALID_STRING`, `FRET_OUT_OF_RANGE`, `PITCH_FRET_MISMATCH` (com sugestão de correção calculada), `MEASURE_DURATION_MISMATCH` (soma rítmica ≠ fórmula de compasso).
  - **Avisos (`severity: 'warning'`):** `ERGONOMIC_STRETCH` (abertura > 4 casas em notas consecutivas rápidas), `ERGONOMIC_JUMP` (salto > 7 casas em semicolcheias sem técnica de slide), `ERGONOMIC_FINGERING` (inconsistência entre dedo e sentido das casas), `ERGONOMIC_CHORD` (acorde largo demais para uma mão).
- **`measure-edit.ts`**
  `replaceMeasures` troca compassos direto no texto do YAML, sem alterar comentários nem formatação do resto do arquivo.
- **`parts.ts`**
  As partes da música. O arquivo só guarda onde cada uma começa (`section`), e `readParts` diz onde acaba: na próxima marca, que pode ser vazia (`section: ""`). `setPart` calcula a parte de cada compasso depois da mudança e regrava só as marcas que ficaram diferentes. Partes com o mesmo nome são a mesma, mas cada repetição tem suas próprias notas, para guardar variações e seguir a gravação compasso a compasso.
- **`techniques.ts`**
  O que liga uma nota à anterior: `linkOf` lê a ligação escrita, `linkMoves` diz que notas mudam de altura na mesma corda, e `linkDirection`, se sobem ou descem.
- **`backing-patterns.ts`**
  Gera eventos determinísticos de bateria (`kick`, `snare`, `rimshot`, `hihat`, `ride`, `click`, `click_accent`) e *comping* harmônico para cada estilo (`metronome_only`, `pop_rock`, `bossa`, `funk`, `jazz_swing`, `ballad`), adaptados à fórmula de compasso (`4/4`, `3/4`, `6/8`, etc.).
- **`ear/`** (treino de ouvido)
  - `items.ts`: o que cada exercício pergunta (`EAR_STEPS`), na ordem em que entra. Um nível é a quantidade de passos já liberados.
  - `question.ts`: sorteia a pergunta sobre um item e corrige a resposta (`gradeEarAnswer`), dizendo com o que cada item foi confundido. As progressões vêm de `generateChordProgression`, filtradas pelos acordes que o nível já trouxe. Em uma frase, os itens são os saltos entre as notas; depois da primeira nota errada, as seguintes não contam. No ritmo, cada item é uma figura que enche um tempo (`EAR_RHYTHMS`), e a resposta tem uma por tempo. Cada figura ataca em momentos só dela, porque a duração de uma nota se confunde com uma pausa.
  - `sound.ts`: as notas de qualquer resposta, certa ou errada, a grafia e o lugar delas no instrumento.
- **`random.ts`**
  `seededRandom`: sorteio que se repete com a mesma semente, usado nas progressões e no treino de ouvido.
- **`importers/chords.ts`, `importers/presets.ts` e `importers/midi.ts`**
  - `chords.ts`: parseia cifras livres com barras (`|`), subdivisões (`Dm7(2) G7(2)`), repetições (`%` / `/`) e cabeçalhos de seção (`[A]`, `Verso:`), emitindo `.epart.yaml` válido em `mode: backing`.
  - `presets.ts`: gera as progressões dos presets nas 12 tonalidades com enarmonia limpa; `buildMarch` repete um padrão em outros tons (marchas modulantes).
  - `midi.ts`: lê buffers `.mid` via `@tonejs/midi`, detecta automaticamente a faixa de baixo (por programa GM `32–39` ou nome e, só na falta deles, pela tessitura média), quantiza as notas, escreve os compassos com `note-line.ts`, ligando as que atravessam a barra, e estima a harmonia por compasso. Uma nota conta para o acorde de cada compasso em que soa, menos quando só o antecipa ou passa um pouco da barra.

---

## 4. Camada CLI — `@epart/cli`

Localização: `packages/cli/src/`

- **`index.ts`:** registra o binário `epart` via `commander` com 4 subcomandos (`validate`, `from-chords`, `midi-inspect`, `info`).
- **`commands.ts`:** implementa cada comando como função testável que retorna `{ exitCode, output, ... }`, separando lógica de I/O de `process.exitCode`.
  - `validate` percorre recursivamente diretórios coletando `.epart.yaml`/`.epart.yml`, formata diagnósticos legíveis ou JSON estruturado (`--json`) e retorna código de saída `0` apenas quando há `0` erros bloqueantes.
  - `from-chords` valida o YAML gerado antes de gravar em disco (`--out`).
  - `midi-inspect` entrega um resumo compacto pensado para caber na janela de contexto de LLMs com mínimo desperdício de tokens.
  - `info` calcula métricas pedagógicas (duração estimada, extensão de pitches, casas mínima/máxima e cordas utilizadas).

---

## 5. Camada Web — `@epart/web`

Localização: `apps/web/`

### 5.1. Hot-Reload e API Local (`vite-plugin-studies.ts`)

O plugin customizado de Vite cria a ponte entre o sistema de arquivos local (`data/studies/`) e o navegador:

```mermaid
sequenceDiagram
    participant Agent as Agente IA / Usuário / LiveLab
    participant Disk as Pasta data/studies/
    participant Vite as vite-plugin-studies.ts
    participant Core as @epart/core (validateEpartYaml)
    participant Web as React Studio (useStudies)

    Note over Vite,Web: Carga inicial via virtual:epart-studies
    Agent->>Disk: Salva arquivo .epart.yaml (ou POST /api/studies)
    Disk->>Vite: chokidar watcher (add / change / unlink)
    Vite->>Vite: Invalida módulo virtual:epart-studies
    Vite-->>Web: WebSocket HMR event "epart:studies-updated"
    Web->>Vite: GET /api/studies (no-store)
    Vite->>Disk: Lê todos os *.epart.yaml
    Vite->>Core: validateEpartYaml(rawYaml) para cada arquivo
    Core-->>Vite: ValidationResult (document + errors + warnings)
    Vite-->>Web: JSON StudiesPayload
    Web->>Web: Atualiza LibraryPage, ScoreView, FretboardView ou DiagnosticsPanel
```

As rotas ficam nos plugins `vite-plugin-*.ts`. O que eles têm em comum fica em `server/`:

- **`http.ts`**: resposta em JSON, leitura do corpo com limite de tamanho (o que passa dele é lido e jogado fora, porque o navegador só vê a resposta depois de enviar tudo), a exigência de JSON, `BadRequestError`, cuja mensagem pode ser mostrada ao usuário, e `guardApi`, que todo plugin chama antes de criar suas rotas: responde `403` a quem chega por um nome que o Vite também recusaria (fora de `localhost`, endereços IP, `server.host` e `server.allowedHosts`). Sem isso, um site poderia apontar o próprio domínio para este computador e usar a API.
- **`study-files.ts`**: lista e valida os arquivos de estudo, escolhe nomes livres e seguros e regrava, apaga e restaura sem sair da pasta. O plugin só trata do pedido e avisa a página.
- **`replace-file.ts`**: troca um arquivo inteiro de uma vez só.

Endpoints expostos durante `npm run dev`:
- **`GET /api/studies`**: lê, valida e retorna todos os `.epart.yaml` ordenados naturalmente.
- **`POST /api/studies`**: recebe `{ title?, filename?, yaml }` em JSON (senão, `415`: exigir esse tipo impede que outro site aberto no navegador crie estudos), executa `validateEpartYaml(yaml)` (retorna `400` se inválido), sanitiza o nome do arquivo (`sanitizeStudyFilename`) com verificação estrita de contenção de caminho (`targetPath.startsWith(studiesDir + path.sep)`), grava em `data/studies/` e dispara `epart:studies-updated`.
- **`PUT /api/studies`**: recebe `{ relativePath, yaml, expectedYaml }` e regrava o estudo só se o arquivo ainda tiver o conteúdo esperado (senão, `409`). A troca é de uma vez só, para uma queda não deixar o arquivo pela metade; se outro programa o segura, tenta por meio segundo e responde `423`. Com `expectedYaml: null`, recria um estudo deletado, desde que o arquivo não exista.
- **`DELETE /api/studies`**: apaga o arquivo e devolve o conteúdo em `yaml`, usado pelo **Desfazer**.
- **Repertório:** as músicas de `data/repertoire/` vêm na mesma lista, com `id` e `relativePath` iniciados por `repertorio/` (`src/repertoire.ts`). `PUT` e `DELETE` escolhem a pasta por esse prefixo; `POST` só cria estudos.
- **`GET /api/recordings/<arquivo>.wav`** (`vite-plugin-recordings.ts`): devolve a gravação de uma música.
- **`GET /api/transcribe`**: informa em `{ ready }` se o transcritor está instalado por inteiro: o modelo do último pacote está lá, e o `setup.mjs` não deixou o `.venv/.unfinished`, que ele cria ao começar e apaga ao terminar. **`POST /api/transcribe`** recebe o WAV no corpo e os dados na URL, e cria a música (seção 5.5). Roda uma por vez e para se a página cancelar.
- **`GET /api/progress`** e **`POST /api/progress`** (`vite-plugin-practice.ts`): leem `data/progress.json` e juntam a ele as novidades enviadas pelo navegador.
- **`GET /api/ear`** e **`POST /api/ear`**: o mesmo, para `data/ear.json`.
- **`POST /api/generate`** e **`POST /api/edit`**: criam e alteram estudos com IA (seção 7).
- **Módulo virtual `virtual:epart-studies`**: pré-carrega os estudos validados também para a build estática de produção (`npm run build`).

### 5.2. Arquitetura de Temas & Design Tokens (`src/theme/`)

- **`tokens.ts`**: define a interface `ThemeTokens` segmentada em quatro domínios:
  - `ui` (superfícies, bordas, textos, acentos, estados de alerta/sucesso, sombras/brilho)
  - `score` (fundo da pauta, linhas, cabeças de nota, cursor, destaque ativo, loop, tablatura, cifras)
  - `fretboard` (madeira, pestana, trastes, marcações, cordas, sombreamento de região)
  - `intervals` (cores semânticas por grau harmônico: `root`, `third`, `fifth`, `seventh`, `scale`, `outside`, `active`).
  - `VERDICT_COLORS` (certo, tempo, errado) depende só do modo claro ou escuro, para ter o mesmo sentido em todos os temas.
- **`themes.ts`**: define os 9 temas; `vaporwave-dark` (paleta neon de alto contraste) é o padrão (`DEFAULT_THEME`, em `ThemeProvider.tsx`). Um tema escuro com a partitura clara, como a `estante`, traz em `sheet` todas as cores do que fica sobre a folha; `sheetTheme()` as escolhe, e o `ScoreView` as aplica só no cartão da partitura. `contrast.test.ts` confere em todos que os textos, as bordas dos campos e a cor do que está ligado se destacam do fundo.
- **`ThemeProvider.tsx`**:
  - Persiste a escolha em `localStorage`.
  - Injeta todos os tokens como CSS Custom Properties (`--epart-ui-*`, `--epart-score-*`, `--epart-fret-*`, `--epart-interval-*`) no elemento `:root`.
  - Expõe `useTheme()` para que `ScoreView` (VexFlow) e `FretboardView` (SVG) acessem exatamente as mesmas cores de forma reativa ao alternar temas.

### 5.3. Motor de Áudio e Sincronização Visual (`src/audio/` & `src/hooks/`)

```mermaid
flowchart LR
    Doc["EpartDocument ativo"] --> Hook["usePlayback.ts"]
    Hook --> Engine["AudioEngine.ts"]

    subgraph Scheduler["Web Audio Lookahead (25ms interval, 140ms lookahead)"]
        Loop["scheduleTick()"]
        Spans["spans[] (startTime, endTime, measureIndex, bpm)"]
        Loop --> Spans
    end

    Engine --> Scheduler
    Loop --> BassBus["bassGain (instrumento do estudo via smplr | Synth)"]
    Loop --> CompBus["compGain (smplr rhodes/guitar | Synth)"]
    Loop --> DrumBus["drumsGain (Bateria/Metrônomo Synth)"]
    Loop --> CountInBus["countInGain (Click 1-2-3-4)"]

    BassBus --> Master["masterGain -> DynamicsCompressor -> AudioContext.destination"]
    CompBus --> Master
    DrumBus --> Master
    CountInBus --> Master

    Spans --> Store["playback-store.ts: getSnapshot() a cada quadro (60fps)"]
    Store -- "usePlaybackValue: só o que mudou" --> Visuals["Cursor, compasso atual, braço, teclado, partes e posição"]
```

Detalhes-chave do `AudioEngine.ts`:
- **Grafo de áudio:** 5 barramentos independentes (`bassGain`, `compGain`, `drumsGain`, `recordingGain`, `countInGain`) somados em `masterGain` → `DynamicsCompressorNode` (proteção contra clipping em acordes densos + graves de `B0`) → saída.
- **O que o motor faz e o que ele pede:** o motor guarda o transporte, o mixer e o agendador, e decide o que soa e quando. Quem faz soar são `StudyInstruments.ts` (o instrumento do estudo e o acompanhamento), `RecordingTrack.ts` (a gravação) e `DrumSynth.ts` (bateria e cliques), sempre em um horário já calculado.
- **Carregamento resiliente de timbres** (`timbres.ts` e `synth.ts`)**:** instancia `Soundfont` (`smplr`) de forma preguiçosa na primeira interação do usuário (respeitando políticas de *autoplay* dos navegadores). Enquanto os SoundFonts carregam ou em ambiente offline, os osciladores/filtros Web Audio embutidos assumem transparentemente. Um timbre que falha é pedido de novo quando volta a ser preciso (no próximo play, ao abrir outro estudo ou na próxima pergunta do treino de ouvido), mas só 10 s depois da falha, para não encher a rede de pedidos sem internet; se ele chega com a música tocando, entra no compasso seguinte. O `smplr` só busca e decodifica as amostras: quem as toca é o `Timbre`, pelo barramento que recebe, porque no `smplr` uma nota com duração marcada não pode ser cortada antes do fim.
- **Recursos de treino integrados ao scheduler:**
  - *Count-in* de 1 compasso antes de iniciar a música.
  - Loop preciso de compassos (`startMeasure..endMeasure`) sem lacunas temporais. O compasso seguinte só é escolhido na hora de agendá-lo, para que ligar, desligar ou mudar o loop valha já no fim do compasso que soa.
  - **Rampa de BPM:** quando o loop vai fechar, pouco antes da volta nova, incrementa `this.bpm` em `stepBpm` até `targetBpm` e notifica a UI via `onBpmChange`. Se o loop mudar nesse instante e não fechar ali, a volta e o incremento são desfeitos.
  - Ligaduras (*ties*) fundidas em uma única nota contínua de áudio, também através da barra de compasso (menos onde o loop começa ou termina); *staccato* (`[.]`) encurta a duração sonora para `45%`.
- **Técnicas:** `linkInto` (core) diz se uma nota sai da anterior. Se sai, ela entra mais suave, e a anterior soa até ela chegar. No *slide*, as casas do caminho soam por até 30 ms cada, antes da chegada, porque as amostras não deslizam a afinação. Onde o loop começa, a nota ligada é tocada normalmente. *Slap* e *pop* usam o timbre `slap_bass_1`, carregado só pelas músicas que têm um dos dois; sem internet, o sintetizador faz um ataque mais brilhante, com o estalo da corda.
- **Gravação** (`RecordingTrack.ts`)**:** cada compasso agenda o seu pedaço do WAV, localizado por `recording.offset` e `recording.bpm`. O WAV é carregado ao abrir a música; se o play vier antes, ele entra no meio do compasso, já alinhado. Em outro andamento, `time-stretch.ts` (WSOLA) muda a duração sem mudar a afinação. O volume é ajustado pelo pico do WAV (`boostFor`), para uma gravação baixa não sumir atrás dos outros canais.
- **Sincronização visual:** `getSnapshot()` entrega o que o motor sabe a `takeSnapshot` (`playback-snapshot.ts`), uma função pura que compara `ctx.currentTime`, descontado o atraso da saída de som (`outputLatency`), com o array `spans[]` e determina em tempo real `currentMeasureIndex`, `currentBeat`, `activeEventId`, `activeEvent` e `activeChord` sem sofrer com *jitter* de timers JS.
- **Um quadro não redesenha a página:** o resultado de `getSnapshot()` muda 60 vezes por segundo e por isso não fica no estado do React. Ele fica em `src/playback-store.ts`, que `usePlayback` cria e atualiza a cada quadro e a cada comando. Cada componente recebe o `PlaybackStore` e assina com `usePlaybackValue(store, seletor)` só a parte que mostra. O seletor tem de devolver um valor primitivo ou um objeto que já existe no documento: um objeto novo a cada leitura redesenharia o componente em todos os quadros. O `App` assina só `status` (tocando, pausado ou parado). Quem responde a cliques e teclas lê o momento com `store.get()`, porque o último desenho pode ser antigo.

### 5.4. Páginas e Componentes de Interface

As páginas ficam no *hash* do endereço (`src/routes.ts` e `src/hooks/useRoute.ts`), o que dispensa regras de servidor na build estática. Ir para Hoje, a Biblioteca, o Repertório, o Ouvido ou o Progresso pausa a reprodução, porque lá não há barra de transporte.

Tamanhos de texto e raios de canto vêm das escalas no topo de `src/styles/global.css`.

O que é do usuário fica por estudo (chave: o `id`, ou seja, o caminho do arquivo; renomear o arquivo começa do zero):

- `src/practice-data.ts`: formato e regras das sessões de prática, das avaliações (`takes`), dos favoritos e dos ajustes, em funções puras usadas também pelo servidor. Cada sessão tem um identificador, e cada escolha, uma data; assim, `mergePractice` junta cópias em qualquer ordem sem perder nem contar em dobro. Cada avaliação guarda também até oito compassos fracos, do pior para o melhor (`weak`); se essa lista vier quebrada, só ela é ignorada.
- `src/synced-store.ts` (usado por `src/practice-store.ts` e `src/ear/ear-store.ts`): grava primeiro no `localStorage` e depois envia só as novidades para o arquivo. Com o servidor desligado, elas seguem na próxima sincronização (ao abrir o app ou voltar à janela). Na primeira vez, importa o que as versões anteriores guardavam no navegador.
- `vite-plugin-practice.ts`: troca o arquivo de uma vez só, para uma queda não o deixar pela metade; um arquivo ilegível é guardado com outro nome, nunca sobrescrito.
- `src/study-settings.ts`: BPM, loop, rampa e mixer. Guarda só o que difere do arquivo, para que mudanças no `.epart.yaml` continuem valendo.
- `src/progress.ts` e `src/hooks/useProgress.ts`: totais por estudo (tempo, última vez e maior BPM), somados das sessões, que `src/components/PracticeLogger.tsx` registra enquanto a música toca. `progress.ts` também calcula o que a página Progresso mostra: tempo por dia ou semana, dias seguidos, BPM por dia, precisão por dia e estudos parados. O que veio das versões anteriores (`imported`) não tem data certa e fica fora do gráfico de tempo.
- `src/day-plan.ts`: plano do dia, em funções puras. `buildDayPlan` escolhe o que praticar (ouvido, um trecho fraco, uma música e um estudo para retomar) só com o que foi praticado antes da meia-noite, para a lista não mudar durante o dia; `itemProgress` mede o quanto de cada item já foi feito hoje. Um compasso deixa de ser fraco quando sai certo em um andamento igual ou maior que o do erro.
- `src/hooks/useStretch.ts`: abre um estudo com um trecho já em loop. O trecho entra por `tryOut`, depois dos efeitos que carregam o estudo, e o loop salvo não muda; aberto de novo sem trecho, o estudo volta ao loop salvo.
- `src/hooks/useStored.ts`: preferências que ficam só no navegador (ordem da biblioteca, ajustes do braço), sincronizadas entre abas.

A página fala com `/api/studies` só por `src/studies-api.ts`, que também dá as mensagens de erro; `useStudies` guarda a lista e a atualiza depois de cada mudança.

Ao recarregar a lista, `useStudies` mantém os objetos dos arquivos que não mudaram (`reuseUnchanged`): um objeto novo contaria como edição do estudo aberto e pararia a música. A rolagem automática fica em `src/score-follow.ts` (cálculo) e `src/hooks/useFollowPlayhead.ts`.

**Onde fica o estado:** uma página desmonta ao sair dela. O que tem de esperar o usuário voltar fica em hooks chamados pelo `App`: `useStudyTools` (notas em revisão, desfazer, partes, avaliação) e `useLiveLab` (progressões). Também ficam lá os efeitos que movem a música: o React roda os efeitos de um filho antes dos do pai, então, em uma página, eles agiriam sobre o estudo que o `usePlayback` ainda vai trocar. A Biblioteca, o Repertório, o `StudyChat` e o `PracticeLogger` continuam montados, escondidos. Os cliques que pedem algo à música são funções puras, montadas a cada desenho: `measure-actions.ts` (compassos e loop), `review-actions.ts` (notas) e `part-actions.ts` (partes).

**Atalhos de teclado:** `src/player-shortcuts.ts` tem uma só tabela com a tecla, onde ela existe, quando pode agir, o que faz e como aparece na lista da barra de reprodução. `src/hooks/usePlayerShortcuts.ts` a segue com um único ouvinte, que sempre lê o estado do último desenho. Só as páginas com reprodução o chamam. As teclas que mudam as notas em revisão ficam no `NoteReviewPanel`: dependem do que está selecionado e têm regras próprias de foco. As duas listas não têm nenhuma tecla em comum, e um teste garante isso.

Componentes em `src/components/`:

| Componente | Responsabilidade |
| --- | --- |
| `App.tsx` | Escolhe a página pela rota e guarda a lista de estudos, o último aberto, os avisos e o único `usePlayback`, que o estudo e o Toque Livre dividem. |
| `PracticePage.tsx` | Página Praticar: cabeçalho, revisão, avaliação, partes e partitura do estudo aberto. Guarda só o que vale enquanto está na tela: a lista de troca e o menu da partitura. |
| `TopBar.tsx` | Navegação entre as páginas, menu de temas e aviso temporário (`ChangeToast`) quando um arquivo de estudo ou música muda. |
| `TodayPage.tsx` | Página Hoje: itens do plano do dia, com motivo, minutos e quanto já foi feito. `src/hooks/useDayPlan.ts` junta a prática, o ouvido e as escolhas (duração, partes ligadas e sugestões trocadas), que ficam só no navegador. |
| `PlanStrip.tsx` | Faixa no topo de Praticar, só para o estudo aberto pelo plano do dia: tempo feito, `Próximo` e `Fechar`. Acompanha o que o `PracticeLogger` salva a cada poucos segundos, e não a música. |
| `StudyCard.tsx` | Cartão de um estudo ou de uma música, com favorito e exclusão, usado na Biblioteca e no Repertório. |
| `LibraryPage.tsx` | Página Biblioteca: cards com busca e filtros (lógica pura em `src/library.ts`), exclusão e gerador com IA. Fica montada ao trocar de página, para não cancelar uma geração em andamento. |
| `RepertoirePage.tsx` / `RecordingForm.tsx` | Página Repertório: cards com situação e busca; formulário que envia a gravação, com BPM detectado e o `RecordingPlayer.tsx`, player próprio para conferir e corrigir o BPM e o início enquanto a música toca. Fica montada ao trocar de página, como a Biblioteca. |
| `SongInfo.tsx` | Botão do cabeçalho com a situação da música aberta; o painel dele grava artista, situação e data no arquivo, com `setSongField`. |
| `NoteReviewPanel.tsx` | Revisão nota a nota; seleção, gravação e desfazer ficam em `src/hooks/useNoteReview.ts`, e as mudanças, em `note-edit.ts` do core. Arrastar uma nota começa em `ScoreView.tsx`. |
| `ContextMenu.tsx` / `ScoreMenu.tsx` / `PartMenu.tsx` | Menu do botão direito: o primeiro cuida do lugar, do foco e do teclado; o segundo, das opções da nota, da pausa ou do compasso; o terceiro, das opções de uma parte no mapa. O `ScoreView` só diz onde foi o clique (`ScorePlace`), e `src/hooks/useScoreMenu.ts` guarda onde o menu da partitura está aberto e o abre também pelo teclado. |
| `PartsBar.tsx` | Mapa das partes, com loop por clique, e as ferramentas para marcar, renomear e aplicar uma parte às repetições. A lógica fica em `src/parts.ts`; o que a barra e o menu da partitura fazem com as partes, em `src/part-actions.ts`; a parte em revisão e a copiada, em `useParts`; a gravação e o desfazer, em `useNoteReview` (`change`). `usePinnedPanels.ts` a mantém no topo, abaixo da revisão, e o braço embaixo, e informa as alturas cobertas (`--pinned` e `--docked`) a quem rola até um compasso. Com pouco espaço, `src/pinned-panels.ts` solta primeiro as partes e depois o braço. |
| `AssessmentPanel.tsx` | Modo Avaliação: entrada, calibração, contagem ao vivo, resultado e treino. A lógica fica em `src/hooks/useAssessment.ts` (seção 5.6). |
| `StudyHeader.tsx` / `StudyDrawer.tsx` | Título e ações do estudo na página Praticar; lista rápida, aberta pelo título, com os estudos e as músicas. |
| `Popover.tsx` / `Icon.tsx` | Botão com painel flutuante e conjunto único de ícones SVG, usados em toda a interface. |
| `LiveLabPage.tsx` / `LiveLab.tsx` | Toque Livre. A página liga os controles (`LiveLab`) ao som, ao salvamento e aos atalhos. As progressões ficam em `src/hooks/useLiveLab.ts`, chamado pelo `App`, porque esperam o usuário voltar e porque a reprodução precisa do documento delas. É um laboratório ao vivo, em memória, com presets, cifra livre, salvamento sob demanda em `data/studies/`, fila da próxima progressão e evolução automática por volta (lógica pura em `src/live-lab.ts`). |
| `ChordCompare.tsx` | Painel que compara um acorde da progressão com outro, ou com ele mesmo em outra posição. A versão A é a progressão atual e a B é um segundo documento em memória, montado por `buildComparison` (`src/live-lab.ts`) com `swapChord` e `compareWith` do core, que mantêm iguais os outros acordes. A alternância acontece no fim da volta, em `advanceOnLoop`, e `src/hooks/useChordComparison.ts` prepara o loop e o baixo-guia e os devolve no fim. |
| `StudyViews.tsx` | O instrumento (braço ou teclado) e a partitura, iguais no estudo e no Toque Livre. Em Praticar, a partitura vem primeiro (`scoreFirst`). |
| `DisplayMenu.tsx` | Menu `Exibir` do cabeçalho de Praticar e do Toque Livre: painéis, camadas das notas e ajustes do braço. `src/display-options.ts` diz o que oferecer em cada música, e `src/hooks/useDisplay.ts` guarda as escolhas, que valem nas duas páginas. |
| `InstrumentPanel.tsx` | Moldura comum do braço e do teclado: acorde atual, legenda e o que soa em palavras. `src/instrument-legend.ts` escolhe as cores da legenda pela música inteira, para ela não mudar a cada acorde. |
| `KeyboardView.tsx` | Teclado de 88 teclas com o acorde/escala atual e as notas de cada mão; substitui o braço no piano. |
| `StudyChat.tsx` | Painel lateral "Editar com IA": conversa sobre o estudo aberto, com alteração de compassos selecionados e desfazer. |
| `Neck.tsx` | Desenho do braço vazio (madeira, trastes, cordas) e a posição de cada casa; usado pelo `FretboardView` e pelas respostas do treino de ouvido. |
| `ear/` | Página Ouvido: `EarHome` (exercícios e níveis), `EarQuestionView` (uma pergunta), `EarSummary` (resultado), `EarProgress` (evolução), `RhythmFigure` (as notas de um tempo, desenhadas com o VexFlow, sem pauta) e `AnswerInstrument` (braço ou teclado que recebe notas, com mouse ou setas). |
| `FretboardView.tsx` | SVG responsivo de 4 a 6 cordas (`0–20` casas) com camada de fundo (mapa harmônico colorido por grau + filtro de região) e camada de frente (nota ativa + dedilhado). |
| `ScoreView.tsx` | A partitura na tela: as linhas de compassos, o cursor, os cliques, a seleção e o arrasto das notas. Cada compasso é um `SingleMeasureSvg`, também usado na impressão. O desenho com o VexFlow (pauta com clave de fá, de sol ou sistema duplo do piano, tablatura alinhada, armadura de clave, acidentes, quiálteras, ligaduras e camadas didáticas) fica em `src/draw-measure.ts`: `drawMeasure` não conhece o React, lê só o que recebe em `MeasureDrawing` e devolve onde cada nota ficou. A divisão em linhas fica em `src/score-layout.ts`: são até 4 compassos por linha, ou menos quando não cabem na largura que `measureWidths` mede em cada um (notas, acidentes, armadura e fórmula de compasso), e um que não cabe nem sozinho encolhe. A forma dos arcos e das linhas das técnicas fica em `src/score-links.ts`: entre dois compassos, cada um desenha a sua metade, e as duas se encontram na barra. Só quando está ligado ao vizinho um compasso é redesenhado junto com ele; uma técnica que a mão não consegue fazer aparece como letra sobre a nota. |
| `ChordChart.tsx` | Grade de acordes (*chord chart*) interativa, usada no modo `backing` ou com partitura e tablatura desligadas. |
| `ProgressPage.tsx` | Página Progresso: resumo da semana, gráfico de tempo, estudos parados, precisão e BPM por estudo. Os gráficos são HTML e SVG com as cores do tema, têm leitura por mouse e setas do teclado e uma tabela com os mesmos valores. |
| `PrintSheet.tsx` | Folha A4 do **Exportar PDF**: monta o estudo inteiro fora da tela, com `PRINT_THEME`, e chama `window.print()`. Reusa os compassos do `ScoreView` e o `ChordChart`; margens e numeração ficam em `@page`, no `global.css`. |
| `TransportBar.tsx` | Play/Pause/Stop, posição, BPM e loop sempre visíveis; painéis `Andamento` (*count-in*, velocidade, rampa de BPM, ritmo), `Mixer` (canais com *Mute*; **Gravação** só aparece quando existe) e atalhos de teclado. |
| `NumberField.tsx` | Campo numérico que aceita digitação: guarda o texto, muda o valor assim que ele é válido e ajusta aos limites ao sair ou com `Enter`. |
| `DiagnosticsPanel.tsx` | Exibe erros bloqueantes com código, linha, compasso, token e sugestão de correção. |
| `StudyWarnings.tsx` | Botão do cabeçalho com os avisos ergonômicos do estudo; cada um leva ao seu compasso. |

### 5.5. Da Gravação à Tab

Antes do envio, `src/recording-tempo.ts` sugere o BPM no próprio navegador: acha os ataques pelo brilho repentino da corda e procura o andamento cujas semínimas, colcheias e semicolcheias caem sobre eles. Metade e dobro contam como a mesma batida; se outro andamento encaixa quase tão bem, não sugere nenhum. Só arredonda para um número inteiro se ele encaixar quase tão bem quanto o valor exato. Em *swing* costuma ficar em dúvida ou errar. `src/audio/RecordingTransport.ts` toca a gravação com o clique, separado do `AudioEngine`, que segue estudos: os dois sons usam o relógio do mesmo `AudioContext`, e pular ou mudar o BPM refaz só os cliques que ainda não soaram.

1. `tools/transcribe/transcribe.py` ouve o WAV com dois métodos, pYIN (altura) e Basic Pitch (ataques), e devolve as notas em segundos, com o tipo de ataque de cada uma. Uma nota sobe uma oitava, e fica marcada, quando o Basic Pitch ouve mais forte a de cima e os harmônicos ímpares da de baixo quase não soam. Nas mudanças de altura sem ataque (`legato`), `glided` diz se o som passou pelos semitons do meio (slide) ou saltou (ligada). `second` é outra altura que o Basic Pitch ouviu começar ao mesmo tempo, quase tão forte e quase tão longa; harmônicos da mais grave e cordas soltas que vibram junto não contam. Ele compila o pYIN antes de abrir processos paralelos: compilando ao mesmo tempo, eles corrompem o cache do numba e a transcrição trava.
2. `packages/core/src/importers/recording.ts` põe as notas na grade de semicolcheias, junta ataques falsos de notas longas, mantém os duvidosos com marca, usa compassos repetidos para resolver dúvidas, escolhe as casas pela frase inteira, na região do braço pedida, e escreve o `.epart.yaml`. Uma nota sem ataque próprio fica na corda da anterior, como ligada ou slide, sempre com marca; na dúvida, ligada. Duas notas juntas vão para cordas ao alcance da mão, também com marca. O que continua duvidoso vai para `review`.
3. `packages/core/src/note-line.ts` lê e escreve a linha de notas em *ticks* (48 por semínima), e `note-edit.ts` altera uma nota regravando só os compassos tocados. Depois de cada mudança, `settleLinks` acerta as ligadas e os slides que ela tocou: vira a direção junto com a melodia e tira a técnica quando a ligação perde o sentido (pausa no meio, mesma altura ou outra corda). As ligações que já não tinham sentido ficam como foram escritas. `copyMeasures` põe as notas de uns compassos no lugar de outros, `previewCopy` diz antes o que mudaria, e `pastePart` copia uma parte com o nome dela. Nas bordas, uma nota segurada continua segurada se o vizinho permitir; se ficar sem ataque, ganha um, com marca de dúvida.

### 5.6. Modo Avaliação (`src/assessment/`)

```mermaid
flowchart LR
    Mic["audio-input.ts + capture-worklet.js"] --> Listener["listener.ts (ataques e alturas)"]
    Engine["AudioEngine.onMeasureScheduled"] --> Expected["score-notes.ts (notas esperadas)"]
    Listener --> Align["align.ts"]
    Expected --> Align
    Align --> Colors["ScoreView (cores ao vivo)"]
    Align --> Report["report.ts"] --> Training["training.ts"]
    Report --> Takes["takes em progress.json"]
```

- **Um relógio só:** o som captado e os compassos agendados usam o `currentTime` do mesmo `AudioContext`. Do que foi ouvido desconta-se o atraso do aparelho, medido por `calibration.ts` e guardado no navegador para cada par de entrada e saída, porque fone, caixa e Bluetooth demoram tempos diferentes. A entrada padrão do sistema é guardada com o nome do aparelho, porque pode ser outra amanhã.
- **`listener.ts`:** acha os ataques no crescimento repentino do espectro e a altura com YIN, somando a curva do começo da nota, porque as cordas graves demoram a mostrar a sua. Se o navegador perde um pedaço do som, o buraco vira silêncio; sem isso, tudo o que vem depois pareceria adiantado.
- **`align.ts`:** casa as notas ouvidas com as da partitura, na ordem e com o menor custo total. Uma nota pulada ou repetida não desloca as seguintes. O mesmo cálculo roda a cada 100 ms para as cores e no fim para o resultado. A contagem ao vivo fica fora do estado do React (`src/live-value.ts`), e só ela é redesenhada; a página espera uma nota mudar de cor.
- **Notas juntas** (`pitch-profile.ts`): cada ataque guarda até 0,25 s do som que vem depois. `align.ts` procura nele os harmônicos que só uma das notas escritas tem; se eles não estão lá, o resultado é `partial`. Uma nota cujos harmônicos são todos da outra, como a oitava, nunca é dada como faltando.
- **Ligadas e slides** têm mais folga no tempo. Se a corda ficou bem mais forte no começo da nota (`rise`), ela foi tocada de novo: `align.ts` marca `struck`, que só vira aviso. Isso vale para notas que saem da anterior na mesma corda (`linked`, de `linkMoves`).
- **Durante a avaliação**, `silenceLead` cala o instrumento do estudo e a gravação, e `play` recebe `forceCountIn` e `once`. O BPM e o loop do treino passam por `tryOut`, que não os grava nos ajustes do estudo. As voltas do treino não entram em `takes`. Enquanto o andamento é da avaliação (`locksTempo`), os controles de BPM, subdivisão e loop ficam travados.
- **Descartar** marca o `take` com `discarded` em vez de apagá-lo: apagado, ele voltaria na junção com outra cópia dos dados.
- **`bass-simulator.ts`:** corda simulada, usada só nos testes.

### 5.7. Treino de Ouvido (`src/ear/`)

- **`ear-data.ts`:** formato de `data/ear.json`. Guarda, por rodada, os acertos e as trocas de cada item; nível, revisão e estatísticas são sempre calculados a partir disso. Fica fora de `progress.json` porque uma versão do app sem o treino o apagaria de lá ao salvar.
- **`ear-review.ts`:** revisão espaçada, subida de nível e escolha do próximo item. Repetir um item antes do dia dele não aumenta o intervalo.
- **`ear-session.ts`:** a rodada, em funções puras. O nível e os itens não mudam no meio dela. Na rodada mista, cada exercício ganha a sua própria rodada nos dados.
- **`src/hooks/useEar.ts`:** junta rodada, som e gravação. Cada resposta é salva na hora, então sair no meio não perde nada.
- **`src/audio/ear-player.ts`:** tocador separado do `AudioEngine`, que segue estudos, com os mesmos timbres (`timbres.ts`). Espera até 4 s por eles e, sem internet, usa um som próprio. O clique do ritmo vem do `DrumSynth`.

---

## 6. Arquitetura de Testes e Verificação

Configuração central em `vitest.config.ts`, apontando o alias `@epart/core` diretamente para o código-fonte TypeScript durante testes:

- **`packages/core/src/core.test.ts`:** testa perfis de 4/5 cordas, conversão MIDI/pitch/casa, parser de tokens (*carry-over*, tercinas, posição-first), harmonia/voicings/mapa de braço, validador (erros bloqueantes + avisos ergonômicos), padrões de acompanhamento, importador de cifras, matriz completa de **7 presets × 12 tons**, e inspeção MIDI.
- **`packages/cli/src/cli.test.ts`:** testa `validate`, `from-chords`, `midi-inspect` e `info` com saída textual e JSON.
- **`packages/core/src/recording.test.ts`**, **`note-line.test.ts`** e **`song-info.test.ts`:** testam a escrita da tab a partir das notas ouvidas, a edição de notas e os dados da música.
- **`apps/web/src/audio/`:** testa o transporte, notas seguradas através da barra, a gravação alinhada, a volta única da avaliação e o esticamento sem mudança de afinação.
- **`apps/web/src/assessment/`:** toca linhas simuladas com erros plantados e confere se cada um é encontrado, e só eles; testa também calibração, resultado e treino.
- **`apps/web/e2e/`** (`npm run test:e2e`, também no CI): abre o app no Chrome, em um servidor e uma pasta de dados próprios (`EPART_DATA_DIR`), com um baixo simulado no lugar do microfone. Cobre calibração, avaliação, treino, descarte, troca de saída e microfone bloqueado, e, na revisão de notas, marcar uma ligada, trocar por slide, desfazer e juntar notas, conferindo o arquivo salvo. No treino de ouvido, monta um compasso no exercício de ritmo e confere a correção. Em `score.test.ts` ficam o espaço das notas, as barras e as ligaduras, na tela e na impressão, e em `phone.test.ts`, o que precisa caber na tela do celular. Confere também o tempo e o BPM que a prática deixa registrados, o que continua como estava ao ir a outra página e voltar (`page-trips.test.ts`), o plano do dia, do trecho em loop à troca de sugestões (`day-plan.test.ts`), e, em `renders.test.ts`, que a página não é redesenhada a cada quadro enquanto a música toca.
- **`apps/web/src/repertoire.test.ts`:** testa o repertório, os dados da transcrição, a prévia da gravação e a detecção do BPM.
- **`apps/web/src/player-shortcuts.test.ts`:** testa a tabela de atalhos: onde cada tecla existe, quando não faz nada e quando fica com o navegador.
- **`apps/web/src/playback-store.test.ts`:** testa o laço de quadros e o que cada componente segue da música.
- **`apps/web/src/pages.test.ts`:** testa rotas, busca e filtros da biblioteca e nomes dos tons.
- **`apps/web/src/practice.test.ts`:** testa ajustes por estudo, progresso, recarga da lista e rolagem automática.
- **`packages/core/src/ear/ear.test.ts`:** percorre todos os itens de todos os níveis e confere que há uma só resposta certa, que as notas cabem no instrumento e que nada soa grave demais.
- **`apps/web/src/ear/ear.test.ts`** e **`apps/web/src/audio/ear-player.test.ts`:** testam datas de revisão, níveis, rodadas completas, junção dos dados e o tocador com os timbres lentos ou fora do ar.
- **`apps/web/src/progress.test.ts`:** testa os cálculos da página Progresso e a junção das avaliações.
- **`apps/web/src/day-plan.test.ts`:** testa a escolha dos itens do plano do dia, a divisão dos minutos, a virada do dia e a troca de sugestões.
- **`apps/web/src/score-layout.test.ts`:** testa a divisão da partitura em linhas e a escolha entre pauta e grade de acordes.
- **`apps/web/src/score-links.test.ts`:** testa a forma dos arcos e das linhas das técnicas, e o encontro das metades na barra de compasso.
- **`apps/web/src/studies-api.test.ts`:** testa os pedidos da página ao servidor e as mensagens quando ele recusa ou não responde.
- **`apps/web/src/studies-server.test.ts`:** sobe um servidor próprio e testa a gravação de um estudo pela API, com o aviso à página, e a recusa de pedidos de outros sites.
- **`apps/web/src/web.test.ts`:** testa integridade da paleta de temas e tokens de intervalo, carregamento/validação do módulo virtual em `vite-plugin-studies.ts`, sanitização de nomes de arquivo (`sanitizeStudyFilename`, em `server/study-files.ts`) e geração em memória do `LiveLab`.

---

## 7. Extensibilidade

A separação atual foi desenhada para evoluir sem refatoração do núcleo:

1. **Novos Temas:** basta adicionar uma entrada em `apps/web/src/theme/themes.ts` respeitando `ThemeTokens` e registrá-la em `ThemeId`.
2. **Novos Instrumentos:**
   - Adicionar o id em `INSTRUMENT_IDS` (`types.ts`) e o `InstrumentProfile` em `instruments.ts`; seletores, CLI e validador o reconhecem a partir daí.
   - Escolher o timbre em `LEAD_SOUNDS` (`StudyInstruments.ts`).
   - Para uma família nova, criar `knowledge/<família>/`, carregada pela IA junto com os guias comuns (`dsl-spec.md` e `harmony.md`).
3. **Painel de IA Embutido (Fase 2 — Visão A):**
   - `vite-plugin-ai.ts` expõe `POST /api/generate` e `POST /api/edit` no servidor dev e monta o prompt com os guias do instrumento; `ai/provider.ts` é o único arquivo que conhece o serviço de IA usado; fala o protocolo *chat completions* e é configurado por `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` e `AI_EFFORT`, lidos do `.env` da raiz por `vite.config.ts`. As duas rotas aceitam `effort` (níveis em `ai/effort.ts`), que tem prioridade sobre `AI_EFFORT`.
   - `ai/study-generator.ts` executa `validateEpartYaml()` em loop de autocorreção (até 3 tentativas), sem depender da rede. Erros precisam ser corrigidos; avisos de ergonomia também voltam para a IA, mas não invalidam o resultado.
   - `ai/study-editor.ts` responde sobre um estudo existente e, com compassos selecionados, pede só esses compassos e os encaixa com `replaceMeasures`.
