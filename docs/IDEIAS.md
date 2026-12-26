# Ideias para o futuro

Nada daqui está decidido nem em andamento. Ao implementar uma ideia, tire-a desta lista.

## Transcrição

- **Reconhecer *slap* e *pop*** (médio): hoje entram como notas comuns, e a técnica é marcada à mão. Falta uma gravação de 1 a 2 minutos com ligadas, slides, *slap*, *pop* e duas notas juntas, cada técnica separada, para calibrar. Ela também serve para conferir os limites das ligadas, dos slides e das notas juntas, ajustados com um baixo simulado e uma música só.

## Treino de ouvido

O maior buraco é o **ritmo**: nenhum exercício o treina, e as frases do **Tirar de ouvido** têm todas as notas com a mesma duração.

### Melhorar os exercícios que existem

- **Timbre de baixo** (pequeno): os timbres à escolha são de piano, violão e guitarra. O som do baixo já é carregado, mas só toca nas progressões.
- **Treinar o que confundo** (pequeno): as trocas já são guardadas em `mixups`, mas só aparecem na **Evolução**. Uma rodada poderia alternar os pares mais trocados.
- **Intervalos acima da oitava** (pequeno): faltam a 9ª e a 10ª, muito usada no baixo.
- **Graus em sequência** (médio): duas ou três notas por pergunta, mais perto de uma linha real.
- **Acordes invertidos** (médio): hoje a tônica está sempre embaixo. Reconhecer a 3ª ou a 5ª no baixo.

### Exercícios novos

- **Ritmo** (médio): ouvir um compasso com clique e escolher ou montar o que foi tocado, de semínimas até síncopes e tercinas.
- **Escalas e modos** (pequeno a médio): maior, menor, dórico, mixolídio, pentatônica e blues.
- **Linhas das suas músicas** (médio): trechos curtos do Repertório, com o som da gravação, para completar as notas que faltam. Só de músicas já revisadas.
- **Responder tocando** (grande): ouvir a frase e repeti-la no baixo, com o detector de notas da avaliação (`src/assessment/listener.ts`). Depende de a avaliação ser testada com um baixo de verdade.

### Ordem sugerida

1. Timbre de baixo, treinar o que confundo e ritmo.
2. Linhas das suas músicas e acordes invertidos.
3. Responder tocando.

### Cuidados

- **Rodada do dia:** tem 10 perguntas e passa por todos os exercícios antes de repetir um. Com sete ou mais, sobraria pouco para a revisão; ela teria de priorizar o que está vencido, sem obrigar todos a aparecer.
- **Níveis:** cada rodada guarda o nível em que foi jogada. Passos novos no meio de `EAR_STEPS` mudam o que os níveis antigos querem dizer; prefira acrescentar no fim.
