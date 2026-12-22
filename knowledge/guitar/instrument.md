# Guitarra e Violão — Mapa, Afinação e Ergonomia

Guia para gerar estudos fisicamente naturais para **guitarra (`electric_guitar_6`, casas 0–22)** e **violão (`acoustic_guitar_6`, casas 0–19)**. Os dois usam a mesma afinação e a mesma escrita.

## 1. Afinação e Altura Real

Escreva sempre em altura real (*concert pitch*). A partitura sai uma oitava acima, na clave de sol (`8vb`).

| Corda | Token | Solta | MIDI |
| --- | --- | --- | --- |
| 6ª (grave) | `E` | `E2` | 40 |
| 5ª | `A` | `A2` | 45 |
| 4ª | `D` | `D3` | 50 |
| 3ª | `G` | `G3` | 55 |
| 2ª | `B` | `B3` | 59 |
| 1ª (aguda) | `e` | `E4` | 64 |

- **Atenção à caixa da letra:** `@E0` é `E2` e `@e0` é `E4`.
- Cordas vizinhas distam 4ª justa (5 semitons), **exceto `G`→`B`, que é 3ª maior (4 semitons)**. Todo desenho que cruza esse par desloca uma casa para a frente na corda `B`.

## 2. Notas de Referência

| Casa | `E` | `A` | `D` | `G` | `B` | `e` |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | E2 | A2 | D3 | G3 | B3 | E4 |
| 1 | F2 | Bb2 | Eb3 | Ab3 | C4 | F4 |
| 2 | F#2 | B2 | E3 | A3 | C#4 | F#4 |
| 3 | G2 | C3 | F3 | Bb3 | D4 | G4 |
| 4 | Ab2 | C#3 | F#3 | B3 | Eb4 | Ab4 |
| 5 | A2 | D3 | G3 | C4 | E4 | A4 |
| 7 | B2 | E3 | A3 | D4 | F#4 | B4 |
| 8 | C3 | F3 | Bb3 | Eb4 | G4 | C5 |
| 10 | D3 | G3 | C4 | F4 | A4 | D5 |
| 12 | E3 | A3 | D4 | G4 | B4 | E5 |

## 3. Ergonomia

1. **Um dedo por casa** em melodias e escalas: na posição 5, casa 5 (`:1`) a casa 8 (`:4`).
2. **Acordes:** no máximo 4 casas entre a mais grave e a mais aguda das notas presas; o ideal são 3. O validador avisa acima de 4.
3. **Quatro dedos, no máximo quatro casas presas diferentes.** Mais notas presas do que dedos só com pestana: várias notas na mesma casa com `:1`.
4. **Uma nota por corda.** Notas vizinhas demais (2ª menor na região grave) costumam não caber.
5. Corda solta usa `:0` ou nenhum dedo.
6. Trocas de acorde para iniciantes: um acorde por compasso, mantendo um dedo comum quando houver.
