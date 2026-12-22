# Harmonia, Campo Harmônico e Desenhos no Braço

Referência prática para construir estudos de acordes, arpejos, escalas/modos e conexões (*voice leading*) no contrabaixo de 4 e 5 cordas.

## 1. Campo Harmônico Maior (Tétrades e Modos)

| Grau | Qualidade | Intervalos | Modo Diatônico | Exemplo em C | Exemplo em G |
| --- | --- | --- | --- | --- | --- |
| I | `maj7` | R, 3, 5, 7 | Ionian | `Cmaj7` | `Gmaj7` |
| ii | `m7` | R, b3, 5, b7 | Dorian | `Dm7` | `Am7` |
| iii | `m7` | R, b3, 5, b7 | Phrygian | `Em7` | `Bm7` |
| IV | `maj7` | R, 3, 5, 7 | Lydian | `Fmaj7` | `Cmaj7` |
| V | `7` | R, 3, 5, b7 | Mixolydian | `G7` | `D7` |
| vi | `m7` | R, b3, 5, b7 | Aeolian | `Am7` | `Em7` |
| vii° | `m7b5` | R, b3, b5, b7 | Locrian | `Bm7b5` | `F#m7b5` |

## 2. Campo Harmônico Menor Natural (Relativo)

| Grau | Qualidade | Modo | Exemplo em Am |
| --- | --- | --- | --- |
| i | `m7` | Aeolian | `Am7` |
| ii° | `m7b5` | Locrian | `Bm7b5` |
| bIII | `maj7` | Ionian | `Cmaj7` |
| iv | `m7` | Dorian | `Dm7` |
| v | `m7` (ou `V7` harm.) | Phrygian (ou Mixo b9 b13) | `Em7` / `E7` |
| bVI | `maj7` | Lydian | `Fmaj7` |
| bVII | `7` | Mixolydian | `G7` |

## 3. Shapes Móveis de Arpejos Tétrades (1 Oitava, Sem Deslocar a Mão)

Use `n` = casa da tônica na corda `S` (funciona idêntico começando em `B`, `E` ou `A`):

### A. `maj7` — Tônica com dedo 2 (mais confortável) ou dedo 4
- **Dedo 2 na tônica (`S: n`):**
  - `R`: corda `S`, casa `n` (`:2`)
  - `3`: corda `S+1`, casa `n-1` (`:1`)
  - `5`: corda `S+1`, casa `n+2` (`:4`)
  - `7`: corda `S+2`, casa `n+1` (`:3`)
  - `8` (oitava): corda `S+2`, casa `n+2` (`:4`)
- **Dedo 4 na tônica (`S: n`, ideal em `E8` para `Cmaj7` na 5ª região):**
  - `R`: `E8:4` (`C2`) → `3`: `A7:3` (`E2`) → `5`: `D5:1` (`G2`) → `7`: `G4:1` (`B2`) → `8`: `G5:2` (`C3`).

### B. `m7` — Tônica com dedo 1 (box perfeito de 4 casas)
- `R`: corda `S`, casa `n` (`:1`)
- `b3`: corda `S`, casa `n+3` (`:4`)
- `5`: corda `S+1`, casa `n+2` (`:3`)
- `b7`: corda `S+2`, casa `n` (`:1`)
- `8`: corda `S+2`, casa `n+2` (`:3`)
- Ex. `Dm7` em `A5`: `D2@A5:1 F2@A8:4 A2@D7:3 C3@G5:1 D3@G7:3`.

### C. `7` (Dominante) — Tônica com dedo 2 ou dedo 4
- **Dedo 2 (`S: n`):** `R` (`S:n:2`), `3` (`S+1:n-1:1`), `5` (`S+1:n+2:4`), `b7` (`S+2:n:2`), `8` (`S+2:n+2:4`).
- **Dedo 4 (`S: n`, ex. `G7` em `B8`):** `G1@B8:4 B1@E7:3 D2@A5:1 F2@A8:4 G2@D5:1`.

### D. `m7b5` (Meio-diminuto) — Tônica com dedo 2 ou dedo 1
- **Dedo 1 (`S: n`):** `R` (`S:n:1`), `b3` (`S:n+3:4`), `b5` (`S+1:n+1:2`), `b7` (`S+2:n:1`).
- **Compacto na 5ª região (`Bm7b5`):** `B1@E7:3 D2@A5:1 F2@A8:4 A2@D7:3`.

## 4. Diretrizes para Estudos de Campo Harmônico
1. **Concentre toda a progressão em uma região de 4–5 casas** (ex.: casas `5–9`) para treinar visualização vertical e independência da corda `B`.
2. **Resolva notas-guia (*guide tones*):** ao mudar de acorde, conecte a última nota do compasso por semitom ou tom à tônica, 3ª ou 5ª do próximo acorde (ex.: `F2` [b7 de G7] resolvendo em `E2` [3 de Cmaj7]).
3. **Informe sempre `chord`** em cada compasso — o motor `@epart/core` escolhe a escala pelo contexto, calcula graus (`R, b3, 3, 5, b7, 7`) e colore o braço. Use `scale` só para pedir outra cor.
