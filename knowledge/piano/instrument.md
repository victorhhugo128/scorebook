# Piano — Escrita, Extensão e Ergonomia

Guia para gerar estudos de piano (`piano_88`) tocáveis e idiomáticos.

## 1. Duas mãos

- `notes` é a **mão direita** (pauta de cima, clave de sol). `left` é a **mão esquerda** (pauta de baixo, clave de fá).
- **Mão esquerda** e direita usam a mesma sintaxe, e **cada uma precisa fechar o compasso sozinha**. Mão parada: `r/1` em `4/4`.
- Escreva só o pitch, sem `@`. Não há `x` nem técnicas de corda; apenas `[.]` (staccato) e `_` (ligadura).
- Sem transposição: `C4` é o dó central e aparece como dó central.

```yaml
title: "Tríades de C e G7"
mode: study
instrument: piano_88
key: C
measures:
  - chord: C
    tip: "Mão direita canta a melodia; a esquerda sustenta."
    notes: "E4/4:1 G4:3 C5/2:5"
    left: "C3/1:5+E3:3+G3:1"
  - chord: G7
    notes: "D5/4:5 B4:3 G4/2:1"
    left: "B2/1:5+F3:2+G3:1"
```

## 2. Registros

| Uso | Região |
| --- | --- |
| Baixos (nota só ou oitava) | `A1`–`G2` |
| Acordes da esquerda | `C3`–`G4` |
| Melodia e acordes da direita | `C4`–`C6` |

Abaixo de `C3`, evite terças e acordes fechados: soam embolados. Use nota só, quinta ou oitava.

## 3. Ergonomia

1. **Alcance:** até uma oitava é confortável; nona (14 semitons) é o limite prático e o validador avisa acima disso.
2. **Até 5 notas por mão**, e o normal são 3 ou 4.
3. As mãos não devem ocupar a mesma tecla ao mesmo tempo.
4. **Dedos:** `:1` polegar a `:5` mínimo. Na direita, `:1` fica na nota mais grave; na esquerda, `:5` fica na mais grave.
5. Tríade em estado fundamental: direita `1-3-5`, esquerda `5-3-1`. Tétrade: direita `1-2-3-5`, esquerda `5-3-2-1`.
6. **Escalas:** dó maior, direita, `1-2-3-1-2-3-4-5`; esquerda, `5-4-3-2-1-3-2-1`. Evite polegar em tecla preta em passagens rápidas.
