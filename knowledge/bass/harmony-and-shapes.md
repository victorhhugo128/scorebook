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

Use `n` = casa da tônica na corda `S` (funciona idêntico começando em `B`, `E` ou `A`).

**Use o desenho padrão de cada acorde.** Nos acordes com 3ª maior (`maj7`, `7`), a 3ª e a 5ª ficam na **mesma corda**; nos acordes com 3ª menor (`m7`, `m7b5`), a tônica e a b3 ficam na mesma corda. Os desenhos de **posição fixa** são exceção: só quando o pedido for tocar tudo sem mudar de posição, e com a `tip` avisando.

### A. `maj7` — Tônica com dedo 2
- **Padrão (`S: n`):**
  - `R`: corda `S`, casa `n` (`:2`)
  - `3`: corda `S+1`, casa `n-1` (`:1`)
  - `5`: corda `S+1`, casa `n+2` (`:4`)
  - `7`: corda `S+2`, casa `n+1` (`:3`)
  - `8` (oitava): corda `S+2`, casa `n+2` (`:4`)
  - Ex. `Cmaj7` em `E8`: `C2@E8:2 E2@A7:1 G2@A10:4 B2@D9:3 C3@D10:4`.
- **Exceção, posição fixa (dedo 4 na tônica):** `C2@E8:4 E2@A7:3 G2@D5:1 B2@G4:1 C3@G5:2`. Abre da casa 4 à 8 e o dedo 1 recua da casa 5 para a 4.

### B. `m7` — Tônica com dedo 1 (box perfeito de 4 casas)
- `R`: corda `S`, casa `n` (`:1`)
- `b3`: corda `S`, casa `n+3` (`:4`)
- `5`: corda `S+1`, casa `n+2` (`:3`)
- `b7`: corda `S+2`, casa `n` (`:1`)
- `8`: corda `S+2`, casa `n+2` (`:3`)
- Ex. `Dm7` em `A5`: `D2@A5:1 F2@A8:4 A2@D7:3 C3@G5:1 D3@G7:3`.

### C. `7` (Dominante) — Tônica com dedo 2
- **Padrão (`S: n`):** `R` (`S:n:2`), `3` (`S+1:n-1:1`), `5` (`S+1:n+2:4`), `b7` (`S+2:n:2`), `8` (`S+2:n+2:4`).
  - Ex. `G7` em `B8`: `G1@B8:2 B1@E7:1 D2@E10:4 F2@A8:2 G2@A10:4`.
- **Exceção, posição fixa (dedo 4 na tônica):** `G1@B8:4 B1@E7:3 D2@A5:1 F2@A8:4 G2@D5:1`.

### D. `m7b5` (Meio-diminuto) — Tônica com dedo 1
- **Padrão (`S: n`):** `R` (`S:n:1`), `b3` (`S:n+3:4`), `b5` (`S+1:n+1:2`), `b7` (`S+2:n:1`), `8` (`S+2:n+2:3`).
  - Ex. `Bm7b5` em `E7`: `B1@E7:1 D2@E10:4 F2@A8:2 A2@D7:1 B2@D9:3`.
- **Exceção, posição fixa (dedo 3 na tônica):** `B1@E7:3 D2@A5:1 F2@A8:4 A2@D7:3`.

## 4. Diretrizes para Estudos de Campo Harmônico
1. **Mantenha a progressão em uma região próxima, sem sacrificar o desenho padrão:** escolha a corda da tônica que deixe os acordes a poucas casas uns dos outros (ex.: casas `5–10`) e aceite pequenas mudanças de posição entre compassos. Só prenda a mão em 4–5 casas se o pedido for posição fixa.
2. **Resolva notas-guia (*guide tones*):** ao mudar de acorde, conecte a última nota do compasso por semitom ou tom à tônica, 3ª ou 5ª do próximo acorde (ex.: `F2` [b7 de G7] resolvendo em `E2` [3 de Cmaj7]).
3. **Informe sempre `chord`** em cada compasso — o motor `@epart/core` escolhe a escala pelo contexto, calcula graus (`R, b3, 3, 5, b7, 7`) e colore o braço. Use `scale` só para pedir outra cor.
