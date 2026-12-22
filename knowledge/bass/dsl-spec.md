# Especificação Compacta da DSL `.epart.yaml`

Referência rápida para gerar e corrigir arquivos `.epart.yaml` antes de rodar `epart validate`.

## 1. Estrutura do Documento

```yaml
title: "Nome do Estudo"
mode: study                 # study | backing
instrument: bass_5_beadg    # bass_5_beadg | bass_4_eadg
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
  mix: { bass: 0.85, comp: 0.7, drums: 0.6 }
  count_in: true            # opcional (contagem inicial)
  fills: true               # opcional (viradas a cada 4 compassos)

measures:
  - section: "A"            # opcional (marca o início de uma seção)
    chord: Dm7              # ou múltiplos: "Dm7(2) G7(2)" ou "Dm7 G7"
    scale: D dorian         # opcional (se omitido, inferido automaticamente); múltiplos separados por "|"
    tip: "Dica didática curta para o compasso."
    notes: "D2/8@A5:1 F2@A8:4 A2@D7:3 C3@G5:1  A2@D7:3 F2@A8:4 E2@A7:3 D2@A5:1"
```

## 2. Gramática dos Tokens (`notes`)

```text
[PITCH | r | x | @STRING+FRET] [/DUR[.]?[t]?] [@STRING+FRET] [:FINGER] [[TECH]]* [_]
```

- **Pitch (sempre *concert pitch*):** `B0`, `E1`, `F#2`, `Bb2`.
- **Pausa / Ghost note:** `r` (pausa), `x` (ghost note / abafada).
- **Duração (`/DUR`):** `/1`, `/2`, `/4`, `/8`, `/16`, `/32`, com ponto opcional (`.`) ou tercina (`t`, ex.: `/8t`).
  - **Carry-over:** se omitida, herda a duração do token anterior no mesmo compasso (primeiro token sem `/DUR` assume `/4`).
- **Posição (`@STRING+FRET`):** cordas `B, E, A, D, G` + casas `0–24` (ex.: `@B5`, `@E8`, `@A0`).
  - **Pitch-first:** `D2/8@A5:1` (validador confere `D2 === @A5`). Se omitir `@`, o motor sugere posição ergonômica.
  - **Posição-first:** `@B5/16:1` (motor deriva automaticamente `E1`).
- **Dedo (`:FINGER`):** `:0` (corda solta), `:1`, `:2`, `:3`, `:4`.
- **Técnicas (`[TECH]`):** `[h]` hammer-on, `[p]` pull-off, `[/]` slide up, `[\]` slide down, `[S]` slap, `[P]` pop, `[.]` staccato.
- **Ligadura (*tie*):** `_` no final do token (ex.: `C2/4@E8:4_`).

## 3. Checklist Antes de Finalizar

1. **Soma rítmica exata:** em `4/4`, os tokens de cada compasso devem somar `4.0` semínimas (em `3/4` = `3.0`; em `6/8` = `3.0`).
2. **Instrumento compatível:** nunca use corda `@B` quando `instrument: bass_4_eadg`.
3. **Coerência `pitch ↔ @CordaCasa`:** em caso de dúvida, rode `epart validate <arquivo>` — o validador aponta exatamente a casa ou o pitch correto.
4. **Modo `backing`:** `notes` é opcional; basta informar `chord` (e opcionalmente `scale`).
5. **Sempre valide via CLI:**
   ```bash
   npm run epart -- validate studies/meu-estudo.epart.yaml
   ```
