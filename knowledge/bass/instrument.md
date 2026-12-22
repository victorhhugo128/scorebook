# Contrabaixo (4 e 5 Cordas) — Mapa, Afinação e Ergonomia

Guia de referência para gerar linhas e exercícios fisicamente naturais para contrabaixo elétrico de **5 cordas (`bass_5_beadg`)** e **4 cordas (`bass_4_eadg`)**.

## 1. Afinações e Altura Real (*Concert Pitch*)

Na DSL `.epart.yaml`, escreva **sempre** em altura real (*concert pitch*). O renderizador transpõe `+1 oitava` automaticamente na clave de fá (`8vb`).

| Corda | Afinação (Concert Pitch) | MIDI | Disponível em |
| --- | --- | --- | --- |
| `B` (5ª) | `B0` | 23 | `bass_5_beadg` |
| `E` (4ª) | `E1` | 28 | `bass_5_beadg`, `bass_4_eadg` |
| `A` (3ª) | `A1` | 33 | `bass_5_beadg`, `bass_4_eadg` |
| `D` (2ª) | `D2` | 38 | `bass_5_beadg`, `bass_4_eadg` |
| `G` (1ª) | `G2` | 43 | `bass_5_beadg`, `bass_4_eadg` |

- **Intervalo entre cordas adjacentes:** 4ª justa (5 semitons).
  - Casa 5 de uma corda = corda solta seguinte (ex.: `@B5 = E1 = @E0`, `@E5 = A1 = @A0`, `@A5 = D2 = @D0`, `@D5 = G2 = @G0`).
- **Extensão:** casas `0` a `24` (uso pedagógico principal entre casas `0` e `15`).

## 2. Notas de Referência no Braço (Casas 0–12)

| Casa | `B` | `E` | `A` | `D` | `G` |
| --- | --- | --- | --- | --- | --- |
| 0 | B0 | E1 | A1 | D2 | G2 |
| 1 | C1 | F1 | Bb1 | Eb2 | Ab2 |
| 2 | C#1 | F#1 | B1 | E2 | A2 |
| 3 | D1 | G1 | C2 | F2 | Bb2 |
| 4 | Eb1 | Ab1 | C#2 | F#2 | B2 |
| 5 | **E1** | **A1** | **D2** | **G2** | **C3** |
| 6 | F1 | Bb1 | Eb2 | Ab2 | C#3 |
| 7 | **F#1** | **B1** | **E2** | **A2** | **D3** |
| 8 | G1 | C2 | F2 | Bb2 | Eb3 |
| 9 | Ab1 | C#2 | F#2 | B2 | E3 |
| 10 | A1 | D2 | G2 | C3 | F3 |
| 11 | Bb1 | Eb2 | Ab2 | C#3 | F#3 |
| 12 | **B1** | **E2** | **A2** | **D3** | **G3** |

## 3. Regras de Ergonomia da Mão Esquerda

1. **1 dedo por casa (região média/aguda, casa 5 em diante):**
   - Ex.: posição na 5ª casa → casa 5 (`:1`), casa 6 (`:2`), casa 7 (`:3`), casa 8 (`:4`).
2. **Região grave (casas 1–4):**
   - Evite aberturas > 3–4 casas sem deslocamento (*micro-shift*), pois os trastes são mais largos (técnica de contrabaixo 1–2–4 funciona bem nas casas 1–3).
3. **Limites práticos (checados pelo validador):**
   - Evite saltos > 4 casas em colcheias/semicolcheias sem mudar de corda ou marcar slide (`[/]` / `[\]`).
   - Evite saltos > 7 casas em semicolcheias sem slide explícito.
   - Corda solta usa `:0` (ou omite dedo); nota presa nunca usa `:0`.

## 4. Vantagem Estratégica do Baixo de 5 Cordas (`BEADG`)

A corda `B` não serve apenas para notas subgraves (`B0–Eb1`):
- **Tocar na região central (casas 5–9) sem ir até a 1ª casa:**
  - `E1` em `@B5`, `F1` em `@B6`, `G1` em `@B8`, `A1` em `@B10` (ou `@E5`).
  - Em progressões `II–V–I` em C (`Dm7 -> G7 -> Cmaj7`), a harmonia fica entre as casas 5 e 10, com os desenhos padrão, sem saltar para `@E3` (`G1`).
- **Muting (abafamento) constante:** em 5 cordas, a corda `B` ressoa facilmente por simpatia; lembre o estudante nas `tip`s de apoiar o polegar da mão direita sobre a corda `B` quando tocar nas cordas `A`, `D` ou `G`.
