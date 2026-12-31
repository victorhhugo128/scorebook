# Especificação Compacta da DSL `.epart.yaml`

Referência rápida para gerar e corrigir arquivos `.epart.yaml` antes de rodar `epart validate`.

## 1. Estrutura do Documento

```yaml
title: "Nome do Estudo"
mode: study                 # study | backing
level: beginner             # opcional: beginner | intermediate | advanced
instrument: bass_5_beadg    # bass_5_beadg | bass_4_eadg | electric_guitar_6 | acoustic_guitar_6 | piano_88
key: C                      # opcional (ex.: C, G, Bb, F#m)
time: 4/4                   # 4/4, 3/4, 6/8, 2/4, 5/4...
tempo:
  default: 80
  min: 50
  max: 130
  ramp_bpm: 5               # opcional (incremento por volta do loop)
backing:
  style: bossa              # metronome_only | pop_rock | rock | ballad | bossa | samba | funk | soul_motown
                            # reggae | jazz_swing | blues_shuffle | slow_blues_6_8
  comp: rhodes              # rhodes | acoustic_guitar | none
  voicing: auto             # opcional, posição dos acordes da cama: auto (perto do acorde anterior) | root (fundamental)
                            # first | second | third (1ª, 2ª e 3ª inversão)
  mix: { bass: 0.85, comp: 0.7, drums: 0.6 }
  count_in: true            # opcional (contagem inicial)
  fills: true               # opcional (viradas a cada 4 compassos)

# Só nas músicas do repertório (data/repertoire/), todos opcionais:
artist: "Nome do Artista"
status: learning            # learning | ready | review
learned: "2026-01-31"       # dia em que a música ficou pronta
recording: { file: musica.wav, bpm: 120, offset: 1.08 }  # escrito pelo transcritor; offset = segundo em que começa o compasso 1
                            # skip: [9, 10] (opcional) = compassos da gravação que foram tirados da tab

measures:
  - section: "A"            # opcional (início de uma parte, que vai até a próxima marca; nomes iguais = a mesma parte)
                            # section: "" acaba a parte anterior sem começar outra
    chord: Dm7              # ou múltiplos: "Dm7(2) G7(2)" ou "Dm7 G7"
    scale: D dorian         # opcional (se omitido, inferido automaticamente); múltiplos separados por "|"
    tip: "Dica didática curta para o compasso."
    notes: "D2/8@A5:1 F2@A8:4 A2@D7:3 C3@G5:1  A2@D7:3 F2@A8:4 E2@A7:3 D2@A5:1"
    # review: [0, 2.5]    # escrito pelo transcritor: tempos (em semínimas, a partir de 0) das notas a conferir
    # left: "..."           # só no piano: mão esquerda, com a mesma sintaxe de notes
```

**Cifras (`chord`):** valem a grafia internacional (`Cmaj7`, `Bm7b5`) e a brasileira (`C7M`, `Bm7(b5)`, `Cº`, `C7/4`, `G7(b9/b13)`).
- Número entre parênteses no fim é **duração em tempos** (`Dm7(2)`), exceto `(9)`, `(11)` e `(13)`, que são tensões. Para os dois: `C7(9)(2)`.
- Acordes sem duração dividem o que sobra do compasso, e precisa sobrar algum tempo: em 4/4, `Dm7(3) G7` vale e `Dm7(4) G7` é erro.
- `C7(4)` significa C7 por 4 tempos; para a quarta suspensa, escreva `C7/4` ou `C7sus4`.
- Sem `scale`, o motor escolhe a escala pelo tom e pelo contexto; informe `scale` só se quiser outra cor:
  - Tom menor: modos da menor natural (`Am7` → `A aeolian`).
  - Dominante que prepara acorde menor → `phrygian dominant`; maior → `mixolydian`.
  - Substituto tritonal, `bVI7` e `bVII7` → `lydian dominant`; acorde maior emprestado (`Abmaj7` em Dó) → `lydian`.
  - Tensões escritas têm prioridade: `G7(#11)` → `lydian dominant`, `G7alt` → `altered`.

## 2. Gramática dos Tokens (`notes`)

```text
[PITCH | r | x | @STRING+FRET] [/DUR[.]?[t]?] [@STRING+FRET] [:FINGER] [[TECH]]* [_]
```

- **Pitch (sempre *concert pitch*):** `B0`, `E1`, `F#2`, `Bb2`.
- **Pausa / Ghost note:** `r` (pausa), `x` (ghost note / abafada).
- **Duração (`/DUR`):** `/1`, `/2`, `/4`, `/8`, `/16`, `/32`, com ponto opcional (`.`) ou tercina (`t`, ex.: `/8t`).
  - **Carry-over:** se omitida, herda a duração do token anterior no mesmo compasso (primeiro token sem `/DUR` assume `/4`).
- **Posição (`@STRING+FRET`):** letra da corda + casa (ex.: `@B5`, `@E8`, `@A0`). No piano não existe posição: escreva só o pitch.
  - Baixo 5 cordas `B, E, A, D, G` e 4 cordas `E, A, D, G`: casas `0–24`.
  - Guitarra (casas `0–22`) e violão (`0–19`): `E, A, D, G, B, e`. **`E` é a 6ª corda (grave) e `e` minúsculo é a 1ª (aguda).**
  - **Pitch-first:** `D2/8@A5:1` (validador confere `D2 === @A5`). Se omitir `@`, o motor sugere posição ergonômica.
  - **Posição-first:** `@B5/16:1` (motor deriva automaticamente `E1`).
- **Dedo (`:FINGER`):** `:0` (corda solta), `:1`, `:2`, `:3`, `:4`. No piano, `:1` (polegar) a `:5` (mínimo).
- **Técnicas (`[TECH]`):** `[h]` hammer-on, `[p]` pull-off, `[/]` slide up, `[\]` slide down, `[S]` slap, `[P]` pop, `[.]` staccato.
  - Ligados e slides ficam na nota **de chegada**, na mesma corda da anterior e sem pausa entre as duas: `D2/8@A5 E2@A7[h] D2@A5[p]`. Subindo é `[h]` ou `[/]`; descendo, `[p]` ou `[\]`.
- **Ligadura (*tie*):** `_` no final do token (ex.: `C2/4@E8:4_`). Vale também através da barra de compasso: ligue a última nota à primeira do compasso seguinte.
- **Acorde (notas simultâneas):** junte as notas com `+`, sem espaços: `C3/4@A3:3+E3@D2:2+G3@G0`.
  - A duração vai **só na primeira nota**; técnicas e ligadura vão **só no fim** e valem para o acorde todo (`...+G3@G0[.]_`).
  - Cada nota tem sua posição e dedo. Em instrumentos de corda, uma nota por corda; sem `@`, o motor escolhe as posições.

## 3. Checklist Antes de Finalizar

1. **Soma rítmica exata:** em `4/4`, os tokens de cada compasso devem somar `4.0` semínimas (em `3/4` = `3.0`; em `6/8` = `3.0`). Um acorde conta uma vez só. No piano, `notes` e `left` fecham o compasso separadamente.
2. **Instrumento compatível:** nunca use corda `@B` quando `instrument: bass_4_eadg`, nem `@`, `x` ou técnicas de corda no piano (só `[.]`).
3. **Coerência `pitch ↔ @CordaCasa`:** em caso de dúvida, rode `epart validate <arquivo>` — o validador aponta exatamente a casa ou o pitch correto.
4. **Modo `backing`:** `notes` é opcional; basta informar `chord` (e opcionalmente `scale`).
5. **Sempre valide via CLI:**
   ```bash
   npx epart validate data/studies/meu-estudo.epart.yaml
   ```
