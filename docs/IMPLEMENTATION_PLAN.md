# e-partitura — Plano Técnico de Implementação (Fase 1)

> **Concluído.** Este plano fica como registro da Fase 1 e pode citar caminhos antigos, como `studies/`, hoje em `data/studies/`. O estado atual está em [ARCHITECTURE.md](./ARCHITECTURE.md).

Este plano traduz a especificação em [SPEC.md](./SPEC.md) em etapas executáveis e incrementais. Cada marco entrega código testado e utilizável de ponta a ponta.

---

## 1. Estrutura do Monorepo e Ferramentas

Usaremos **npm workspaces** nativo (Node 22 / npm 10 já disponíveis no ambiente) com TypeScript compartilhado:

```text
e-partitura/
├── package.json                  # Workspaces + scripts raiz (dev, build, test, epart)
├── tsconfig.base.json            # Configuração TS compartilhada
├── docs/
│   ├── SPEC.md
│   └── IMPLEMENTATION_PLAN.md
├── knowledge/
│   └── bass/                     # Base de conhecimento modular para IA (4 e 5 cordas)
│       ├── instrument.md
│       ├── harmony-and-shapes.md
│       ├── technique-drills.md
│       ├── grooves-and-styles.md
│       └── dsl-spec.md
├── studies/                      # Arquivos .epart.yaml observados com hot-reload
│   ├── 01-campo-harmonico-c-maior.epart.yaml
│   ├── 02-ii-v-i-bossa-5cordas.epart.yaml
│   ├── 03-independencia-1324.epart.yaml
│   └── 04-backing-campo-g-maior.epart.yaml
├── packages/
│   ├── core/                     # @epart/core — DSL, validador, teoria, MIDI/cifra
│   └── cli/                      # @epart/cli  — binário `epart`
└── apps/
    └── web/                      # @epart/web  — Estúdio React + Vite + VexFlow + Áudio
```

### Dependências Principais
- **`@epart/core`:** `yaml`, `zod`, `tonal`, `@tonejs/midi`, `vitest` (dev).
- **`@epart/cli`:** `@epart/core`, `commander` (ou parser leve de argumentos).
- **`@epart/web`:** `react`, `react-dom`, `vite`, `@epart/core`, `vexflow`, `smplr` (SoundFonts no Web Audio com fallback sintetizado offline).

---

## 2. Etapas de Implementação

### Etapa 1 — Bootstrap do Monorepo & `@epart/core` (DSL + Validador + Teoria)
**Objetivo:** Ter o formato `.epart.yaml` funcionando, validado e coberto por testes automatizados antes de qualquer UI.

1. **Setup do workspace:**
   - Criar `package.json` raiz, `tsconfig.base.json`, `.gitignore` e esqueletos de `packages/core`, `packages/cli` e `apps/web`.
2. **Perfis de instrumento (`packages/core/src/instruments.ts`):**
   - Definir `bass_5_beadg` (`B0, E1, A1, D2, G2`, 24 casas, `clef: 'bass'`, `displayOctaveShift: +1`) e `bass_4_eadg` (`E1, A1, D2, G2`, 24 casas).
   - Funções puras: `fretToMidi(inst, string, fret)`, `midiToPitch(midi)`, `findPositionsForPitch(inst, pitch)`, `suggestPosition(inst, pitch, anchorFret)`.
3. **Parser da gramática compacta (`packages/core/src/token-parser.ts`):**
   - Parsear tokens de nota no formato `[PITCH | @STRING+FRET][/DUR[.]][@STRING+FRET][:FINGER][[TECH]][_]`, pausas (`r`), *ghost notes* (`x`), herança de duração (*carry-over*), pontuações (`.`) e tercinas (`t`).
   - Derivar automaticamente `pitch` quando o token for posição-first (`@B5/16:1` → `E1`).
4. **Parser do documento & Teoria (`packages/core/src/parser.ts`, `harmony.ts`):**
   - Schema `zod` validando metadados (`title`, `mode`, `instrument`, `key`, `time`, `tempo`, `backing`, `measures`).
   - Suporte a múltiplos acordes por compasso (`"Dm7(2) G7(2)"`), calculando início/duração em *beats* de cada evento e cada acorde.
   - Via `tonal`: resolver notas do acorde/escala, calcular automaticamente o grau/intervalo de cada nota tocada (`R`, `b3`, `3`, `5`, `b7`, `7`, etc.), gerar mapa de posições no braço por grau (`root | third | fifth | seventh | scale`) e gerar *voicings* da cama harmônica confinados à região média (`C3–G4`) com *voice leading* suave.
5. **Validador Musical & Ergonômico (`packages/core/src/validator.ts`):**
   - **Erros bloqueantes:** sintaxe inválida, soma rítmica diferente da fórmula de compasso, corda/casa inexistente no instrumento, divergência `pitch ↔ @string+fret` (sugerindo a casa ou pitch corretos), cifra não reconhecida.
   - **Avisos ergonômicos:** abertura > 4 casas em notas consecutivas rápidas sem deslocamento, saltos > 7 casas em semicolcheias sem slide, dedilhado inconsistente.
6. **Padrões de Acompanhamento (`packages/core/src/backing-patterns.ts`):**
   - Gerador determinístico de eventos de bateria/metrônomo + levadas de harmonia (`metronome_only`, `pop_rock`, `bossa`, `funk`, `jazz_swing`, `ballad`) sincronizados com a fórmula de compasso e acordes.
7. **Testes unitários (`vitest`):**
   - Cobertura para parser de tokens, herança de duração, modo posição-first, coerência 4 vs 5 cordas, validação de fechamento de compasso, erro de `pitch ↔ fret` e geração de mapa de braço/voicings.

**Critério de pronto:** `npm test` passa 100% validando documentos válidos e detectando cada classe de erro musical/ergonômico com mensagens claras.

---

### Etapa 2 — CLI (`@epart/cli`), Importadores (Cifra/MIDI) & Base de Conhecimento
**Objetivo:** Fechar o fluxo Agente-First completo no terminal antes de abrir o navegador.

1. **Importadores em `@epart/core/src/importers/`:**
   - `chords.ts`: parseia progressões de cifra (`| Dm7 | G7 | Cmaj7 |` ou texto colado) e produz `.epart.yaml` em `mode: backing` (pronto para tocar ou servir de esqueleto para a IA).
   - `midi.ts`: usa `@tonejs/midi` para extrair BPM, fórmula de compasso, lista de faixas, faixa de baixo quantizada em compassos e estimativa de acordes por compasso em formato compacto legível por LLM.
2. **CLI `epart` (`packages/cli`):**
   - `epart validate <arquivo-ou-pasta> [--json]` — valida e retorna erros/avisos com linha/compasso/token.
   - `epart from-chords "<progressão>" [--key C] [--instrument bass_5_beadg] [--style pop_rock] [--out <arquivo>]`
   - `epart midi-inspect <arquivo.mid> [--track <n>] [--out <resumo>]`
   - `epart info <arquivo.epart.yaml>` — resumo de compassos, acordes, extensão de notas e casas usadas.
3. **Base de Conhecimento v1 (`knowledge/bass/`):**
   - Redigir os 5 guias modulares enxutos e acionáveis: `instrument.md`, `harmony-and-shapes.md`, `technique-drills.md`, `grooves-and-styles.md` e `dsl-spec.md`.
4. **Estudos Iniciais (`studies/`):**
   - Criar os 4 estudos de exemplo (campo harmônico C maior 5 cordas, II-V-I bossa usando corda B, drill 1-3-2-4 com rampa de BPM, e backing do campo harmônico de G maior) e validá-los com `epart validate studies/`.

**Critério de pronto:** `npm run epart -- validate studies/` retorna 0 erros em todos os estudos iniciais, e `from-chords` / `midi-inspect` executam com testes unitários passando.

---

### Etapa 3 — Estúdio Web: Sistema de Temas, Hot-Reload, Partitura & Braço Interativo
**Objetivo:** Interface visual completa, responsiva ao tema e sincronizada com a pasta `studies/`.

1. **Plugin Vite de Hot-Reload (`apps/web/vite-plugin-studies.ts`):**
   - Expõe endpoint local de dev com a lista e conteúdo parseado/validado de `studies/*.epart.yaml`.
   - Observa alterações em `studies/` via watcher do Vite e envia evento HMR para o frontend atualizar instantaneamente (inclusive mostrando erros de validação na tela se a IA salvar um arquivo com erro temporário).
2. **Arquitetura de Temas & Design Tokens (`apps/web/src/theme/`):**
   - `tokens.ts`: interface `ThemeTokens` dividida em `ui`, `score` (VexFlow), `fretboard` e `intervals` (`root`, `third`, `fifth`, `seventh`, `scale`, `active`).
   - `themes.ts`: preset padrão **`vaporwave-dark`** construído sobre a paleta definida em `SPEC.md` (`#F2B3EE`, `#EE05F2`, `#6805F2`, `#A3CFD9`, `#05F2DB` + fundos escuros de alto contraste) e preset alternativo `light-paper`, com injeção automática em CSS Custom Properties (`:root`) e contexto React `ThemeProvider` / `useTheme()` — zero cores *hardcoded* nos componentes, SVGs ou chamadas VexFlow.
   - Seletor de tema no topo da aplicação com persistência em `localStorage`.
3. **Renderizador de Partitura e Tablatura (`apps/web/src/components/ScoreView.tsx`):**
   - Usa **VexFlow** em SVG para renderizar:
     - Clave de fá com transposição visual automática `+1 oitava` (`8vb`).
     - Tablatura de 4 ou 5 linhas sincronizada verticalmente.
     - Overlays ligáveis/desligáveis: nome das notas, graus/intervalos, dedilhado, cifras e dicas por compasso.
   - Lê todas as cores (pauta, notas, texto, cursor, nota ativa) do `useTheme()`.
   - Interação: clique nos compassos para selecionar trecho de loop (`A → B`).
4. **Braço Interativo do Baixo (`apps/web/src/components/FretboardView.tsx`):**
   - SVG customizado para 4 ou 5 cordas (`G` no topo → `B` embaixo), casas `0–20` (com marcações nas casas 3, 5, 7, 9, 12, 15, 17, 19).
   - **Camada de fundo:** destaca o shape do acorde/escala do compasso atual colorido por grau (`root`, `third`, `fifth`, `seventh`, `scale`) usando os tokens do tema.
   - **Camada de frente:** acende a casa exata tocada no momento + dedo da mão esquerda (`1–4`) + rótulo configurável (nota ou intervalo).
5. **Barra de Scaffolding & Biblioteca Lateral:**
   - Sidebar listando os estudos de `studies/` (filtráveis por modo: Estudo / Backing) + barra de toggles instantâneos (`Partitura`, `Tablatura`, `Braço`, `Nomes`, `Graus`, `Dedilhado`, `Cifras/Dicas`).

**Critério de pronto:** Abrir `npm run dev` renderiza os 4 estudos de `studies/` sem erros, alternar entre tema escuro e claro atualiza UI + VexFlow + Fretboard integralmente, e salvar um `.epart.yaml` atualiza o navegador em < 1s.

---

### Etapa 4 — Motor de Áudio, Cama Harmônica, Mixer & Controles de Treino
**Objetivo:** Transformar o leitor visual em um estúdio de prática gostoso de tocar junto.

1. **Motor de Áudio (`apps/web/src/audio/AudioEngine.ts`):**
   - Scheduler Web Audio com *lookahead* preciso (evitando drift de `setInterval`).
   - Instrumentos via `smplr` (SoundFonts carregados sob demanda) com fallback sintetizado limpo via Web Audio caso offline:
     - Baixo elétrico (`electric_bass_finger`, resposta firme até `B0`).
     - Cama harmônica selecionável: Rhodes (`electric_piano_1`) ou Violão (`acoustic_guitar_nylon`), tocando os *voicings* médios (`C3–G4`) gerados pelo `@epart/core`.
     - Bateria/percussão leve + clique de metrônomo.
2. **Sincronização Visual:**
   - Estado de playback (`currentMeasure`, `currentBeat`, `activeEventId`, `activeChord`) atualizado em `requestAnimationFrame` para acender a nota na partitura e no braço com latência mínima.
3. **Barra de Transporte & Mixer (`apps/web/src/components/TransportBar.tsx`):**
   - Play / Pause / Stop + atalho de teclado (`Espaço`).
   - Slider/input de BPM (40% a 150%) + preset de **Rampa de BPM** (`+N BPM` a cada volta do loop até o BPM alvo).
   - **Contagem inicial (*count-in*)** de 1 compasso (ligável/desligável).
   - **Loop de compassos** (início/fim configuráveis ou clicando na partitura).
   - **Mixer rápido:** sliders de volume + botões *Mute* independentes para **Baixo**, **Harmonia** e **Ritmo**.

**Critério de pronto:** Tocar qualquer estudo em loop com baixo + piano/violão + bateria sincronizados com o cursor na partitura e no braço; mutar o baixo deixa a cama harmônica limpa para tocar junto; rampa de BPM incrementa automaticamente a cada volta.

---

### Etapa 5 — Modo Gerador de Progressões / Backing Interativo na UI
**Objetivo:** Permitir criar e praticar progressões livres estilo *play-along* direto no navegador.

1. **Construtor de Progressões (`apps/web/src/components/BackingBuilder.tsx`):**
   - Seleção rápida de:
     - **Instrumento:** 5 cordas (`BEADG`) ou 4 cordas (`EADG`).
     - **Tom:** qualquer tonalidade (`C` a `B`).
     - **Presets prontos:** Campo Harmônico Maior, Campo Harmônico Menor Natural, `II–V–I` Maior, `II–V–I` Menor, Ciclo de Quartas, Pop `I–V–vi–IV`, Blues 12 compassos.
     - **Campo livre de cifra:** colar/editar `| Dm7 | G7 | Cmaj7 | A7 |` usando o mesmo parser `importers/chords.ts` do `@epart/core`.
     - **Estilo & Cama Harmônica:** `pop_rock`, `bossa`, `funk`, `jazz_swing`, `ballad`, `metronome_only` + Rhodes / Violão.
   - Gera o documento em memória na hora (tocável imediatamente com o braço atualizando acorde a acorde) e oferece botão **"Copiar `.epart.yaml`"** (ou salvar na pasta `studies/` via endpoint local de dev).

**Critério de pronto:** Usuário seleciona um tom e progressão (ou digita acordes), aperta Play e vê o braço do baixo de 5 cordas mudar os shapes de acorde/escala em tempo real junto com piano/violão e bateria.

---

## 3. Verificação Final da Fase 1

Antes de encerrar a Fase 1, validar o conjunto completo:
1. `npm test` — todos os testes de `@epart/core` e `@epart/cli` verdes.
2. `npm run build` — compilação TypeScript limpa em todos os workspaces sem erros de tipo.
3. `npm run epart -- validate studies/` — 100% dos estudos iniciais aprovados.
4. Teste end-to-end no navegador (`npm run dev`):
   - Alternar todos os toggles de *scaffolding* (Partitura, Tab, Braço, Nomes, Graus, Dedilhado, Cifras).
   - Trocar temas de cor e verificar UI + VexFlow + Fretboard SVG.
   - Editar um `.epart.yaml` em `studies/` e confirmar hot-reload imediato.
   - Testar playback com mixer (mutar baixo), loop, count-in, rampa de BPM e Modo Backing.

---

## 4. Preparação para a Fase 2 (Fora deste ciclo inicial)
- Como `@epart/core`, `knowledge/bass/` e o validador já ficam isolados, adicionar o painel de chat/IA no app web (Visão A) exigirá apenas uma rota de API chamando a LLM com os módulos de `knowledge/bass/` e rodando o mesmo `validate()` em loop antes de renderizar.
