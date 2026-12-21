# Drills Técnicos — Independência, Velocidade e Precisão

Estruturas padronizadas para exercícios técnicos puros no contrabaixo (4 e 5 cordas). Use o modo **posição-first** (`@B5/16:1 @B7:3 ...`) para máxima clareza de digitação e zero erro de enharmonia.

## 1. Permutações de Independência (1-2-3-4)

Existem 24 permutações possíveis dos 4 dedos. Organize a progressão didática em 3 níveis:
- **Nível 1 (Fluidez):** `1-2-3-4`, `4-3-2-1`, `1-2-4-3`, `4-3-1-2`.
- **Nível 2 (Alternância / Cruzamento):** `1-3-2-4`, `4-2-3-1`, `1-4-2-3`, `3-2-4-1`.
- **Nível 3 (Independência dedos 3 e 4):** `2-4-3-1`, `3-4-2-1`, `1-3-4-2`, `2-3-4-1`.

**Regra de ouro:** prefira a região das **casas 5–8** (`5:1, 6:2, 7:3, 8:4`) para drills de velocidade/independência antes de descer para as casas 1–4.

## 2. Saltos de Cordas (*String Crossing*)

Treinam coordenação entre mão direita (alternância rigorosa indicador/médio) e abafamento da mão esquerda:
- **Pulo de 1 corda (5 cordas):** `B → A → E → D → A → G` e retorno `G → D → A → E → B`.
- **Pulo de 2 cordas:** `B → D → E → G`.
- **Oitavas e décimas:** `@B5:1 @A7:3` (`E1 → E2`), `@E5:1 @D7:3` (`A1 → A2`).

## 3. Precisão Rítmica e Subdivisões

- **Pirâmide rítmica:** alternar semínimas (`/4`), colcheias (`/8`), tercinas (`/8t`) e semicolcheias (`/16`) na mesma célula melódica.
- **Deslocamento de acento / Ghost notes (`x`):** intercalar notas abafadas (`x/16@A5`) para construir ataque percusivo e controle de *muting*.
- **Staccato (`[.]`):** treinar corte limpo da nota soltando a pressão da mão esquerda sem levantar o dedo da corda.

## 4. Rampa de Velocidade (`ramp_bpm`)

Para drills técnicos em loop:
- Configure `backing: { style: metronome_only, comp: none }`.
- Defina `tempo: { default: 70, min: 50, max: 140, ramp_bpm: 5 }` (ou `+3 BPM` para semicolcheias difíceis).
- Nas dicas (`tip`), lembre de priorizar **tensão zero, dedos próximos às cordas (*flying fingers* evitados) e som uniforme** antes de subir o BPM.

## 5. Exemplo Canônico Validado (Posição-First)
```yaml
measures:
  - tip: "Alternância rigorosa i/m na mão direita; abafe a corda B ao subir."
    notes: "@B5/16:1 @B7:3 @B6:2 @B8:4  @E5:1 @E7:3 @E6:2 @E8:4  @A5:1 @A7:3 @A6:2 @A8:4  @D5:1 @D7:3 @D6:2 @D8:4"
```
