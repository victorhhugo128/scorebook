# e-partitura — Visão de Produto & Especificação Arquitetural

> Software web didático de partituras e prática musical, projetado desde a base para que inteligências artificiais gerem, validem e adaptem exercícios e estudos musicais com precisão musical e ergonômica.

---

## 1. Visão Geral e Princípios

### Propósito
Criar um estúdio de prática para estudo solo que combine:
1. **Geração assistida por IA sem fricção**, apoiada por uma DSL compacta, um validador determinístico e uma **base de conhecimento específica por instrumento**.
2. **Aprendizado progressivo (*scaffolding*)**, permitindo estudar com apoio visual completo (braço interativo, shapes de acordes/escalas, tablatura, nomes das notas, intervalos e dedilhado) e ir desligando cada camada gradualmente até dominar a **leitura de partitura na clave de fá** e a navegação no braço.
3. **Prática musical contextualizada**, sempre com opção de cama harmônica (piano/violão) e ritmo (bateria/metrônomo), tanto em exercícios escritos quanto em progressões livres.

### Escopo Inicial
- **Instrumento principal:** Contrabaixo de **5 cordas (`BEADG`)** e **4 cordas (`EADG`)**, ambos suportados nativamente.
- **Foco pedagógico inicial:**
  1. Fixação de **campo harmônico**, **desenhos de acordes (tríades/tétrades/arpejos)** e **escalas/modos** no braço.
  2. **Leitura de partitura** na clave de fá (sem depender de leitura formal no início).
  3. **Técnica pura:** independência dos dedos, velocidade, precisão rítmica e saltos de cordas.
- **Entradas:** Prompt para IA, **Cifras/Progressões** e arquivos **MIDI**. A transcrição de áudio ficou fora do escopo inicial e entrou depois, para gravações só do baixo (ver o Marco 5).
- **Plataforma:** Web (TypeScript).

### Estratégia de Evolução (B → A)
- **Fase 1 (Code-First / Agente-First):** Núcleo musical + DSL + CLI de validação/importação + Base de Conhecimento + Estúdio Web local com *hot-reload* sobre uma pasta `data/studies/`. Qualquer agente de IA gera/edita os arquivos `.epart.yaml`, valida via CLI e o navegador atualiza instantaneamente para a prática.
- **Fase 2 (App Web All-in-One):** Plug-in de um painel/chat de IA diretamente no aplicativo web, reutilizando exatamente o mesmo núcleo (DSL, validador, base de conhecimento e motor de áudio), com edição localizada por compasso e biblioteca de estudos.

---

## 2. Modos de Prática

O estúdio web opera em **dois modos complementares** que compartilham o mesmo motor de áudio, teoria e braço interativo:

### Modo 1 — Estudo Escrito (Partitura / Exercício)
Abre um arquivo `.epart.yaml` com notas escritas compasso a compasso.
- Ideal para: leitura na clave de fá, estudos de campo harmônico escritos, transcrições/adaptações de MIDI, linhas sobre músicas reais e drills técnicos (permutações 1-2-3-4, saltos de cordas, precisão).
- Suporta rampa de BPM, loop de trechos e alternância livre das camadas visuais.

### Modo 2 — Gerador de Progressões / Backing (Estilo Play-Along)
Funciona como um *play-along* interativo (inspirado no iReal Pro, mas com foco visual no braço do baixo):
- O usuário escolhe um **campo harmônico / progressão** (ex.: `II–V–I` em qualquer tom, ciclo de quartas, progressão pop/rock/jazz, ou cola uma cifra) + **estilo de acompanhamento** + **andamento**.
- O app toca a cama harmônica (piano/violão + bateria) em loop enquanto o **braço do baixo atualiza em tempo real a cada acorde**, destacando a tônica, as notas do acorde (`R`, `3`, `5`, `7`) e a escala sugerida na região escolhida.
- Ideal para: fixar visualmente onde caem os desenhos no braço durante mudanças de acorde, improvisar linhas e praticar condução livremente.

---

## 3. A DSL `.epart.yaml` (Otimizada para IA)

Os arquivos usam **YAML** para metadados/estrutura e uma **notação textual compacta** para os eventos de cada compasso, reduzindo drasticamente tokens e pontos de falha de LLMs.

### Regras de Ouro da DSL
1. **Altura real (*Concert Pitch*) sempre:** A IA escreve as notas na altura sonora real (`B0`, `E1`, `A1`, `D2`, `G2`), que bate 1:1 com MIDI, física do braço e áudio. O renderizador da clave de fá transpõe visualmente **+1 oitava (`8vb`)** automaticamente, seguindo o padrão oficial de partituras de contrabaixo.
2. **Herança de duração (*carry-over*):** Se uma nota omitir `/dur`, herda a duração da nota anterior no compasso (reduz repetição e erros rítmicos).
3. **Dois modos de escrita na mesma gramática:**
   - **Pitch-first (harmonia/escalas/músicas):** `D2/8@A5:1` — o validador confirma se a casa `A5` corresponde a `D2`. Se `@A5` for omitido, o motor pode sugerir a posição ideal para a região atual.
   - **Posição-first (drills técnicos):** `@B5/16:1 @B6:2 @B7:3 @B8:4` — o motor deriva automaticamente o pitch real (`E1, F1, F#1, G1`) e renderiza a partitura.
4. **Cálculo automático de teoria:** Ao informar `chord` (e opcionalmente `scale`) no compasso, o motor calcula automaticamente os intervalos (`R`, `b3`, `3`, `5`, `b7`, `7`, etc.) de cada nota e o mapa do braço — a IA não precisa anotar graus manualmente.
5. **Múltiplos acordes por compasso:** Suporte a subdivisão harmônica simples, ex.: `chord: "Dm7(2) G7(2)"` (2 tempos cada).

### Gramática dos Tokens de Nota
```text
[PITCH | @STRING+FRET] [/DUR[.] ] [@STRING+FRET] [:FINGER] [[TECH]] [_]
```

| Elemento | Exemplos | Significado |
| --- | --- | --- |
| Pitch | `B0`, `E1`, `F#2`, `Bb2` | Altura real (*concert pitch*) |
| Pausa / Ghost | `r`, `x` | Pausa (`r`) ou nota abafada / *ghost note* (`x`) |
| Duração | `/1`, `/2`, `/4`, `/8`, `/16`, `/8.`, `/8t` | Semibreve a semicolcheia, pontuada (`.`), tercina (`t`); herda anterior se omitida |
| Posição no braço | `@B5`, `@E0`, `@A7`, `@D5`, `@G4` | Corda (`B, E, A, D, G`) + número da casa (`0–24`) |
| Dedo mão esquerda | `:0` (solta), `:1`, `:2`, `:3`, `:4` | Dedilhado exibido na partitura/braço |
| Técnicas | `[h]`, `[p]`, `[/]`, `[\]`, `[S]`, `[P]`, `[.]` | Hammer-on, pull-off, slide up/down, slap, pop, staccato |
| Ligadura (*tie*) | `_` ao final do token | Liga a duração à próxima nota de mesma altura |

### Exemplo A — Estudo de Campo Harmônico (5 cordas)
```yaml
title: "Arpejos Tétrades II-V-I em C (Região da 5ª casa)"
mode: study
instrument: bass_5_beadg
key: C
time: 4/4
tempo: { default: 80, min: 50, max: 130 }
backing:
  style: bossa
  comp: rhodes             # rhodes | acoustic_guitar | none
  voicing: auto            # opcional: posição dos acordes da cama (auto | root | first | second | third)
  mix: { bass: 0.85, comp: 0.7, drums: 0.6 }

measures:
  - chord: Dm7
    scale: D dorian
    tip: "Desenho compacto na 5ª casa; observe a 3ª menor (F2) e a 7ª menor (C3)."
    notes: "D2/8@A5:1 F2@A8:4 A2@D7:3 C3@G5:1  A2@D7:3 F2@A8:4 E2@A7:3 D2@A5:1"

  - chord: G7
    scale: G mixolydian
    tip: "Aproveite a corda B (casa 8) para tocar o G1 sem deslocar a mão."
    notes: "G1/8@B8:4 B1@E7:3 D2@A5:1 F2@A8:4  D2@A5:1 B1@E7:3 A1@E5:1 G1@B8:4"

  - chord: Cmaj7
    scale: C ionian
    tip: "Resolução estável no C2 (E8)."
    notes: "C2/8@E8:4 E2@A7:3 G2@D5:1 B2@G4:1  C2/2@E8:4"
```

### Exemplo B — Drill Técnico (Independência + Rampa de Velocidade)
```yaml
title: "Permutação 1-3-2-4 com Salto de Cordas (5 cordas)"
mode: study
instrument: bass_5_beadg
time: 4/4
tempo: { default: 70, min: 50, max: 140, ramp_bpm: 5 }
backing:
  style: metronome_only
  comp: none

measures:
  - tip: "Mantenha os dedos próximos às cordas e alterne indicador/médio na mão direita."
    notes: "@B5/16:1 @B7:3 @B6:2 @B8:4  @E5:1 @E7:3 @E6:2 @E8:4  @A5:1 @A7:3 @A6:2 @A8:4  @D5:1 @D7:3 @D6:2 @D8:4"
  - tip: "Retorno descendente mantendo a mesma posição."
    notes: "@G8/16:4 @G6:2 @G7:3 @G5:1  @D8:4 @D6:2 @D7:3 @D5:1  @A8:4 @A6:2 @A7:3 @A5:1  @E8:4 @E6:2 @E7:3 @E5:1"
```

### Exemplo C — Progressão Livre (Modo Backing)
```yaml
title: "Campo Harmônico de Sol Maior — Ciclo Diatônico"
mode: backing
instrument: bass_5_beadg
key: G
time: 4/4
tempo: { default: 90, min: 60, max: 130 }
backing:
  style: pop_rock
  comp: acoustic_guitar
  mix: { bass: 0.0, comp: 0.8, drums: 0.7 }

measures:
  - { chord: Gmaj7,  scale: G ionian }
  - { chord: Am7,    scale: A dorian }
  - { chord: Bm7,    scale: B phrygian }
  - { chord: Cmaj7,  scale: C lydian }
  - { chord: D7,     scale: D mixolydian }
  - { chord: Em7,    scale: E aeolian }
  - { chord: F#m7b5, scale: F# locrian }
  - { chord: Gmaj7,  scale: G ionian }
```

---

## 4. Base de Conhecimento por Instrumento (`knowledge/bass/`)

Para evitar que a IA gere linhas genéricas "pensadas como piano", o projeto mantém uma base modular de conhecimento consultada pelos agentes antes de criar ou adaptar estudos:

- **`instrument.md`** — Afinações (`BEADG` e `EADG`), mapeamento completo do braço, convenção de clave de fá `8vb`, ergonomia (*1 dedo por casa* na região média/aguda e abertura confortável nas casas graves 1–4), uso estratégico da corda `B` para tocar na região central do braço com menos deslocamento horizontal.
- **`harmony-and-shapes.md`** — Campos harmônicos (maior, menor natural/harmônica/melódica), desenhos de tríades e tétrades em 4 e 5 cordas, digitações de escalas e modos em 1 e 2 oitavas, conexões entre acordes por região (*voice leading* no braço).
- **`technique-drills.md`** — Estruturas de exercícios para independência dos dedos (permutações 1-2-3-4), saltos de cordas, alternância de mão direita, abafamento (*muting* de cordas soltas, crítico em 5 cordas), velocidade progressiva e precisão rítmica.
- **`grooves-and-styles.md`** — Vocabulário geral para estudos musicais variados (Rock/Pop, Funk/Soul, Bossa/MPB, Jazz/Walking Bass, Ballad) e relação do baixo com o bumbo da bateria.
- **`../dsl-spec.md`** (comum a todos os instrumentos) — Referência condensada da sintaxe `.epart.yaml` + exemplos canônicos já validados.

> A estrutura `knowledge/<instrumento>/` permite adicionar novos instrumentos sem alterar o núcleo do sistema. Guitarra, violão e piano já entraram assim.

### Estratégia de Obtenção e Evolução da Base de Conhecimento
Em vez de despejar PDFs longos em busca vetorial (onde LLMs perdem precisão), a base é construída e evoluída em **4 camadas complementares**:
1. **Conhecimento determinístico (gerado por código):** mapa de notas do braço (`BEADG` e `EADG`, casas `0–24`), fórmulas de acordes/escalas/campos harmônicos e posições equivalentes — gerenciados pelo `core/` (via `tonal`), com zero alucinação.
2. **Curadoria inicial de regras acionáveis (v1):** arquivos curtos e objetivos redigidos como checklists e padrões validados de contrabaixo (ergonomia, shapes canônicos, drills técnicos, células rítmicas), todos acompanhados de exemplos `.epart.yaml` validados.
3. **Destilação de materiais próprios:** síntese de anotações pessoais, aulas, vídeos, cifras e padrões extraídos via `epart midi-inspect` de músicas reais para expandir os guias com o vocabulário musical do usuário.
4. **Ciclo de feedback prático no instrumento:** ajustes descobertos tocando (ex.: passagens desconfortáveis ou shapes especialmente bons) são promovidos a novas regras nos arquivos de `knowledge/bass/` ou diretamente no validador ergonômico.

### Consumo Modular pela IA
Os arquivos são carregados sob demanda conforme a tarefa (na Fase 1 pelo agente, na Fase 2 por seleção dinâmica de contexto), evitando excesso de tokens:
- **Drill técnico** → `instrument.md` + `technique-drills.md` + `dsl-spec.md`.
- **Campo harmônico / escalas / arpejos** → `instrument.md` + `harmony-and-shapes.md` + `dsl-spec.md`.
- **Estudo sobre MIDI / Cifra** → `instrument.md` + `grooves-and-styles.md` + `dsl-spec.md` + resumo gerado pelo CLI.

---

## 5. Validador Musical & Ergonômico

Um motor determinístico em TypeScript (exposto via CLI `epart validate <arquivo>`) cria um **ciclo fechado de autocorreção** para a IA:

- **Validação estrutural e rítmica (erros bloqueantes):**
  - Sintaxe YAML e gramática dos tokens.
  - Fechamento exato dos tempos de cada compasso conforme `time` (ex.: `4/4`, `3/4`, `6/8`).
  - Acorde/escala reconhecidos pelo motor de teoria.
- **Validação física do instrumento (erros bloqueantes):**
  - Corda existe no instrumento selecionado (ex.: rejeitar corda `B` em `bass_4_eadg`).
  - Casa está dentro do número de casas do braço (`0–24`).
  - Coerência exata entre `pitch` e `@CordaCasa` quando ambos são fornecidos (ex.: acusa erro se `C2@A5` for escrito, sugerindo `D2@A5` ou `C2@A3` / `C2@E8`).
- **Heurísticas ergonômicas (avisos orientativos):**
  - Abertura excessiva da mão esquerda sem deslocamento (ex.: > 4 casas entre notas consecutivas rápidas nas casas graves).
  - Saltos bruscos de posição (> 7 casas) em semicolcheias sem indicação de slide.
  - Dedilhado incompatível com a ordem das casas na mesma região.

---

## 6. Fluxos de Entrada (Prompt, Cifra e MIDI)

1. **Prompt direto (via Agente de IA):**
   - O usuário pede um estudo (ex.: *"exercício de arpejos do campo harmônico de Ré maior em 5 cordas na região da 5ª casa"*).
   - O agente consulta `knowledge/bass/`, gera `data/studies/<nome>.epart.yaml`, roda `epart validate` até passar limpo, e o navegador recarrega automaticamente.
2. **Importação de Cifra (`epart from-chords`):**
   - Recebe uma progressão textual (ex.: `| Am7 | D7 | Gmaj7 | Cmaj7 |` ou cifra colada) e gera um arquivo `.epart.yaml` em `mode: backing` (já pronto para tocar junto!) ou como esqueleto para a IA preencher linhas de estudo.
3. **Importação de MIDI (`epart midi-inspect`):**
   - Lê um arquivo `.mid`, identifica BPM, fórmula de compasso, faixas disponíveis, extrai a faixa de baixo (se houver) quantizada em resumo legível + estimativa de acordes por compasso.
   - A IA usa esse resumo compacto para transcrever/limpar a linha para 5 cordas com digitação ergonômica ou derivar exercícios progressivos (nível iniciante → avançado) baseados na música.

---

## 7. Estúdio Web — Visualização e Motor de Áudio

### Visualizações Alternáveis (Scaffolding)
Barra de toggles instantâneos no topo do leitor:
- **Painéis principais:**
  - `[x] Partitura (Clave de Fá 8vb)` — renderizada com **VexFlow**, com cursor sincronizado em tempo real.
  - `[x] Tablatura (4 ou 5 cordas)` — renderizada com **VexFlow** alinhada à partitura.
  - `[x] Braço Interativo do Baixo (SVG)` — construído sob medida com **2 camadas**:
    - *Fundo:* mapa da escala/arpejo do acorde atual colorido por função (`R`, `3`, `5`, `7`, notas da escala), com opção de filtrar por região do braço.
    - *Frente:* casa exata da nota tocada agora + dedo da mão esquerda (`1–4`).
- **Camadas didáticas (overlays):**
  - `[x] Nome das notas (C, Eb)`
  - `[x] Graus / Intervalos (R, b3, 5, b7)`
  - `[x] Dedilhado (1–4)`
  - `[x] Cifras e Dicas por compasso`

### Sistema de Temas e Esquema de Cores Configurável
A interface, o braço SVG e o renderizador de partitura (VexFlow) não devem ter cores fixas (*hardcoded*) espalhadas pelos componentes. Toda a paleta será centralizada em **Design Tokens (CSS Custom Properties + objeto de tema tipado)** para permitir alterar ou adicionar esquemas de cores facilmente após a implementação:
- **Tokens de UI:** fundo, superfícies/cards, bordas, textos primário/secundário, cor de destaque (*accent*) e estados de controle.
- **Tokens de Partitura (VexFlow):** fundo da pauta, linhas/claves/notas, cursor de playback e destaque da nota ativa.
- **Tokens Musicais & Braço (SVG):** cor da madeira/escala, trastes, cordas, marcações de casa e **paleta semântica de intervalos** (`root`, `third`, `fifth`, `seventh`, `scale`, `active-note`) — garantindo contraste e coerência entre o braço e os overlays.
- **Presets & Troca Rápida:** suporte nativo a múltiplos temas em um único arquivo/diretório (ex.: tema padrão `vaporwave-dark` baseado na paleta abaixo, além de `light-paper` estilo partitura impressa), facilmente editáveis ou extensíveis via CSS/JSON sem alterar a lógica dos componentes.

#### Paleta Base Inicial (Tema Padrão `vaporwave-dark`)
```css
.Vaporwave-1-hex { color: #F2B3EE; } /* Rosa pastel — detalhes secundários / 7ª */
.Vaporwave-2-hex { color: #EE05F2; } /* Magenta neon — destaque primário / Tônica (R) */
.Vaporwave-3-hex { color: #6805F2; } /* Roxo elétrico — acento estrutural / superfícies derivadas */
.Vaporwave-4-hex { color: #A3CFD9; } /* Ciano suave — texto secundário / notas da escala / 5ª */
.Vaporwave-5-hex { color: #05F2DB; } /* Turquesa neon — cursor ativo / 3ª / ação principal */
```
*(Os fundos escuros e neutros de contraste são derivados dessa família para preservar leitura confortável da partitura e do braço por longas sessões, mantendo o tema 100% substituível via Design Tokens.)*

### Motor de Áudio & Ferramentas de Prática
- **Timbres agradáveis (Web Audio + SoundFonts / Samples):**
  - Baixo elétrico com resposta limpa até o `B0` (5ª corda).
  - Cama harmônica (**Rhodes / Piano Elétrico** ou **Violão Acústico**) com *voicings* automaticamente posicionados na região média (**C3–G4**, sem invadir os graves do baixo).
  - Bateria/percussão leve por estilo + metrônomo claro.
- **Mixer individual:** volume e botão *Mute* independentes para **Baixo**, **Harmonia** e **Ritmo** (essencial para mutar o baixo e tocar junto).
- **Controles de treino:**
  - Controle contínuo de BPM (ex.: 40% a 150%).
  - **Loop de compassos** (selecionar compasso inicial e final).
  - **Contagem inicial (*count-in*)** de 1 compasso antes de começar.
  - **Rampa de BPM** (ex.: inicia em 70 BPM e sobe +5 BPM a cada repetição do loop até o alvo — ideal para drills de velocidade/independência).
  - **Metrônomo de precisão** (opção futura de *gap click* / clique apenas nos tempos 2 e 4).

---

## 8. Arquitetura Técnica e Roadmap

### Estrutura Sugerida do Repositório (TypeScript)
```text
e-partitura/
├── docs/
│   └── SPEC.md               # Este documento
├── knowledge/
│   └── bass/                 # Base de conhecimento para a IA (4 e 5 cordas)
├── data/studies/             # Estudos e progressões em .epart.yaml (hot-reload)
├── packages/
│   ├── core/                 # Parser DSL, validador, teoria (tonal), MIDI/Cifra
│   └── cli/                  # Comandos: validate, midi-inspect, from-chords
└── apps/
    └── web/                  # Estúdio React + Vite + VexFlow + Fretboard SVG + Áudio
```

### Stack Principal
- **Linguagem:** TypeScript (compartilhado entre `core`, `cli` e `web`).
- **Teoria Musical:** `tonal` (acordes, escalas, campos harmônicos, intervalos).
- **MIDI:** `@tonejs/midi` (leitura e análise de arquivos `.mid`).
- **Partitura e Tablatura:** `vexflow`.
- **Braço do Baixo:** componente SVG customizado em React (controle total de cores por grau, 4/5 cordas, cursor ao vivo).
- **Estilização & Temas:** CSS Custom Properties (Design Tokens) centralizados em um módulo de temas compartilhado entre UI, SVG do braço e renderização VexFlow.
- **Áudio:** Web Audio API + samples/SoundFont (`smplr` ou `Tone.js` + soundfonts).
- **Hot-Reload local:** plugin leve no Vite servindo e observando a pasta `data/studies/`.

### Roadmap
Os marcos 1 a 7 estão concluídos.

1. **Marco 1 — Núcleo & Ferramentas da IA:** Parser `.epart.yaml`, validador musical/ergonômico de 4 e 5 cordas, CLI `epart validate`, base de conhecimento `knowledge/bass/` e 3–5 estudos de exemplo (campo harmônico + drill técnico + backing).
2. **Marco 2 — Estúdio Web (MVP Praticável):** Leitor com hot-reload da pasta `data/studies/`, partitura (clave de fá `8vb`) + tablatura (VexFlow), braço interativo de 4/5 cordas com shapes/intervalos, toggles de scaffolding, player com baixo + cama harmônica + ritmo, mixer e loop.
3. **Marco 3 — Treino Avançado & Importadores:** Modo Backing / Gerador interativo de progressões no app, Rampa de BPM + count-in, CLI `epart from-chords` e `epart midi-inspect`.
4. **Marco 4 — Fase 2 (Visão A):** Painel de IA integrado direto no navegador (gerar estudos, variar compassos específicos e adaptar nível sem sair do app) + expansão para outros instrumentos.
5. **Marco 5 — Repertório:** página de músicas, transcrição local de gravações só do baixo, revisão das notas no navegador e gravação tocando junto da tab.
6. **Marco 6 — Avaliação:** ouvir o baixo, comparar com a partitura e treinar os compassos fracos.
7. **Marco 7 — Treino de ouvido:** exercícios de percepção com revisão ao longo dos dias.
