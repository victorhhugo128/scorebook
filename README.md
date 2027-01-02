# e-partitura

> Estúdio web didático de partituras, tablatura, braço interativo e prática musical — projetado desde a base para que inteligências artificiais gerem, validem e adaptem estudos de contrabaixo, guitarra, violão e piano com precisão musical e ergonômica.

---

## Visão Geral

O **e-partitura** combina três pilares em um único monorepo TypeScript:

1. **Formato `.epart.yaml` (DSL otimizada para IA) + Validador Determinístico (`@epart/core`)** — sintaxe compacta em altura real (*concert pitch*) com herança rítmica, modos *pitch-first* e *posição-first*, cálculo automático de teoria/intervalos/voicings e validação musical e ergonômica.
2. **Fluxo Agente-First no Terminal (`@epart/cli` + `knowledge/`)** — comandos para validar estudos, importar cifras, inspecionar arquivos MIDI e consultar estatísticas, apoiados por uma base de conhecimento modular por instrumento.
3. **Estúdio Web Interativo (`@epart/web`)** — leitor com *hot-reload* automático sobre as pastas `data/studies/` e `data/repertoire/`, partitura + tablatura via VexFlow, braço interativo SVG de 4 a 6 cordas, teclado de piano, motor de áudio Web Audio com SoundFonts + fallback sintetizado, mixer, ferramentas de treino e **Toque Livre** (laboratório de progressões e criação de backing tracks).

---

## Funcionalidades

### 1. DSL `.epart.yaml` e Motor de Teoria (`@epart/core`)
- **Instrumentos nativos:**
  - `bass_5_beadg` — Contrabaixo 5 cordas (`B0, E1, A1, D2, G2`, 24 casas, clave de fá `8vb`).
  - `bass_4_eadg` — Contrabaixo 4 cordas (`E1, A1, D2, G2`, 24 casas, clave de fá `8vb`).
  - `electric_guitar_6` / `acoustic_guitar_6` — Guitarra (22 casas) e violão (19 casas), `E2, A2, D3, G3, B3, E4`, clave de sol `8vb`; a 1ª corda é `e` minúsculo.
  - `piano_88` — Piano, com `notes` (mão direita, clave de sol) e `left` (mão esquerda, clave de fá).
- **Notação compacta de eventos:**
  - **Acordes:** `C3/4@A3:3+E3@D2:2+G3@G0` (notas simultâneas unidas por `+`).
  - **Pitch-first:** `D2/8@A5:1` (valida coerência física entre nota e casa; sugere posição caso `@corda+casa` seja omitido).
  - **Posição-first (drills técnicos):** `@B5/16:1 @B7:3 @B6:2 @B8:4` (deriva o pitch real automaticamente para áudio e partitura).
  - Suporte a pausas (`r`), *ghost notes* (`x`), herança de duração (*carry-over*), pontuações (`.`), tercinas (`t`), ligaduras (`_`) e técnicas (`[h]`, `[p]`, `[/]`, `[\]`, `[S]`, `[P]`, `[.]`). Na partitura e na tablatura, a nota ligada ganha um arco com **H** ou **P** desde a anterior, e o *slide*, uma linha inclinada, também de um compasso para o outro e no PDF. Ao tocar, a nota ligada entra mais suave e sem corte, e o *slide* passa rápido pelas casas do caminho; no baixo, *slap* e *pop* têm timbre próprio.
  - Múltiplos acordes por compasso (ex.: `"Dm7(2) G7(2)"`).
- **Teoria musical automática (via `tonal`):**
  - Resolução de cifras e escalas/modos (com inferência de escala padrão por acorde/tom).
  - Classificação automática do grau/função harmônica de cada nota (`root`, `third`, `fifth`, `seventh`, `scale`, `outside`).
  - Geração de mapa completo do braço por acorde/escala.
  - Geração de *voicings* para a cama harmônica confinados à região média (`C3–G4`) com *voice leading* suave, sem invadir os graves do baixo.
- **Validador Musical & Ergonômico:**
  - **Erros bloqueantes:** sintaxe YAML/token inválida, fechamento rítmico divergente da fórmula de compasso, corda/casa inexistente no instrumento, divergência `pitch ↔ @corda+casa` (com sugestão de correção) e cifra/escala inválida.
  - **Avisos ergonômicos:** abertura excessiva (> 4 casas em passagens rápidas), saltos bruscos (> 7 casas em semicolcheias sem slide) dedilhado inconsistente e acordes largos demais para uma mão.
- **Padrões de acompanhamento determinísticos:** `metronome_only`, `pop_rock`, `bossa`, `funk`, `jazz_swing` e `ballad`.

### 2. CLI `epart` e Importadores (`@epart/cli`)
- `epart validate <arquivo-ou-pasta> [--json]` — valida estudos individualmente ou em lote, reportando linha, compasso, token e sugestão.
- `epart from-chords "<progressão>"` — converte cifras (ex.: `"| Dm7 | G7 | Cmaj7 | % |"`, incluindo subdivisões `"| Dm7(2) G7(2) | Cmaj7 |"`) em um arquivo `.epart.yaml` pronto em `mode: backing`. Sem `--time` e `--tempo`, usa o compasso e o andamento do estilo.
- `epart midi-inspect <arquivo.mid>` — analisa arquivos MIDI (`@tonejs/midi`), identifica BPM, fórmula de compasso, faixas disponíveis, extrai a faixa de baixo quantizada (em semicolcheias ou, nos tempos em que couber melhor, em tercinas de colcheia) e estima acordes por compasso em formato compacto para consumo por IA. Se a fórmula de compasso ou o andamento mudar no meio do arquivo, o relatório avisa: ele usa só os primeiros.
- `epart info <arquivo.epart.yaml>` — exibe resumo estruturado de compassos, duração estimada, acordes, contagem de notas, extensão de pitches, casas e cordas utilizadas.
- Em `from-chords` e `midi-inspect`, `--out <arquivo>` grava o resultado. Se o arquivo já existir, o comando para sem tocar nele; `--force` sobrescreve.
- Com `--json` (em `validate`, `midi-inspect` e `info`), os erros também saem em JSON, na saída padrão: `{ "valid": false, "error": "…" }`. O código de saída é 1.

### 3. Estúdio Web (`@epart/web`)
- **Sete páginas**, cada uma com endereço próprio (o botão voltar do navegador funciona e cada estudo tem seu link):
  - **Hoje** (`#/hoje`): é onde o app abre. Mostra o plano do dia, de 20 ou 30 minutos. O próximo item vem em destaque, e cada um diz por que está ali, quantos minutos pede e abre no lugar certo. Uma barra soma o que já foi feito no dia.
  - **Biblioteca** (`#/biblioteca`): todos os estudos, com busca, favoritos e filtros por tipo, instrumento, tom e nível. **Continuar** abre o último estudo praticado, e a lista pode ser ordenada pelos mais recentes.
  - **Repertório** (`#/repertorio`): as músicas que você já toca ou está aprendendo, separadas dos estudos, com artista, situação (`Aprendendo`, `Pronta`, `Relembrar`) e data em que aprendeu. Como na Biblioteca, dá para marcar favoritas, ordenar pelas mais recentes e apagar. Abrem no mesmo player, com loop, PDF e progresso. Na música aberta, o botão com a situação guarda esses dados.
  - **Praticar** (`#/praticar/<estudo>`): a partitura e os controles de reprodução. Em um notebook, o primeiro compasso já aparece inteiro ao abrir. Pelo menu, abre o último estudo; um endereço que não existe mais mostra **Estudo não encontrado**. Clique no título para abrir outro estudo ou música, ou use as setas.
  - **Toque Livre** (`#/toque-livre`): o laboratório de progressões.
  - **Ouvido** (`#/ouvido`): o treino de ouvido.
  - **Progresso** (`#/progresso`): tempo no instrumento por dia ou por semana, dias seguidos (o treino de ouvido também conta), precisão das avaliações, evolução do BPM em cada estudo e os estudos parados há uma semana ou mais. Quem sugere o que retomar é Hoje.
- **Plano do dia:** a página Hoje divide o tempo entre até quatro partes, e você liga só as que quiser:
  - **Ouvido:** a Rodada do dia, com quantos itens há para rever.
  - **Trecho fraco:** até quatro compassos que saíram errados nas avaliações, já em loop, sem mudar o loop salvo do estudo. Um compasso sai da lista quando você o acerta em um andamento igual ou maior que o do erro. Os que têm notas em dúvida na transcrição não entram.
  - **Música:** a que está em `Aprendendo` ou `Relembrar` há mais tempo sem tocar.
  - **Retomar:** um estudo parado há uma semana ou mais; sem nenhum, um favorito ou um que você nunca tocou.
  - Uma parte sem nada a sugerir dá o seu tempo às outras. Cada item se completa sozinho, com o tempo tocado no dia (pausas não contam) ou com as 10 perguntas do ouvido; o botão dele passa a oferecer mais, sem destaque. A lista usa o que foi praticado até ontem e por isso não muda durante o dia. **Trocar** traz outra sugestão, só por hoje.
  - Em **Praticar**, um estudo aberto pelo plano ganha uma faixa no topo, com o tempo já feito. Quando ele se completa, a faixa avisa sem parar a música; **Próximo** abre o item seguinte, e **Fechar** tira a faixa.
- **Resposta visual:** a barra do dia enche ao abrir Hoje, um item concluído ganha um destaque rápido, o resultado de uma avaliação conta até o valor, e o ícone do **Loop** dá um giro a cada volta. Quem pede menos movimento ao sistema não vê nada disso.
- **Hot-Reload em tempo real sobre `data/studies/`:** salvar, criar ou remover qualquer `.epart.yaml` em `data/studies/` atualiza o navegador instantaneamente, exibindo inclusive os erros de validação na tela (`DiagnosticsPanel`).
- **Avisos de digitação:** trechos difíceis para a mão, como uma troca de posição rápida, aparecem em um botão no cabeçalho do estudo. **Compasso …** leva até ele na partitura.
- **Transcrever gravação (servidor dev, instalação opcional):**
  - Em **Repertório → Transcrever gravação**, envie um WAV só do baixo, gravado com metrônomo, e confira BPM, compasso e onde começa o tempo 1. O app detecta o BPM; se vier a metade ou o dobro, corrija com **½** e **2×**, e se ele ficar em dúvida, o campo vem vazio. O valor pode vir quebrado, como 138,09: mantenha assim, porque um décimo de diferença já desloca a tab no fim da música. Em **Região do braço**, escolha as casas onde você toca, ou deixe **Automática**. O **player** toca a gravação inteira com o clique: pause, clique para pular, arraste a onda para navegar, use a roda do mouse para o zoom, arraste a linha do tempo 1 e mude o BPM enquanto ouve, com as batidas desenhadas sobre a onda. A tecla `F` abre em tela cheia. A tab sai em cerca de um minuto, sem enviar o áudio para a internet.
  - A tab é um rascunho bom, não uma versão final: as notas em que o transcritor ficou em dúvida vêm marcadas, como as repetidas que podem ser uma só e as que ele subiu uma oitava. Quando a altura muda sem um novo ataque, a nota sai como **ligada**, ou como **slide** se o som passou pelas casas do caminho. As duas se confundem, por isso vêm sempre marcadas: em **Corrigir notas**, a tecla `T` troca uma pela outra. Uma segunda nota tocada junto também entra, com a mesma marca, quando soa tão forte quanto a primeira e não é um harmônico dela, como a oitava. A menor figura é a semicolcheia; tercinas, *swing*, *slap*, *pop* e *ghost notes* não são detectados, e as casas são uma sugestão. Notas que não existem no baixo escolhido em **Escrever para** ficam de fora, e o app avisa quantas foram.
- **Corrigir notas (servidor dev):** na página Praticar, clique em uma nota para levar a música até ela e para juntar à anterior, dividir, separar uma ligadura, mover, mudar início, fim, altura, oitava ou casa, ou apagar. As ferramentas ficam em três grupos: **Nota**, **Ritmo** e **Técnica**. Em **Nota**, os botões mudam a altura em meio tom ou uma oitava, e a lista ao lado troca a corda e a casa sem mudar a altura (com várias notas, **Corda** leva todas para a corda vizinha, mais grave ou mais aguda). Em **Ritmo**, a lista escolhe a duração da nota, sem mudar onde ela começa. Em **Mover**, dá para levar a **Nota** inteira ou só o **Início** ou o **Fim**, e o **Passo** define quanto eles andam por clique: semicolcheia, colcheia, semínima ou tercina de colcheia. Para levar a nota a qualquer outro tempo, também em outro compasso, **arraste-a** na partitura ou na tablatura: uma marca mostra o tempo em que ela vai cair, de **Passo** em **Passo**, e `Esc` cancela. As outras notas ficam onde estão: a nota arrastada acaba onde a próxima começa e só substitui uma nota que comece exatamente no mesmo tempo. Se ela for uma das selecionadas, todas vão junto. Em **Dividir** ficam também juntar e separar ligadura. Dá para dividir ao meio ou em semicolcheias, colcheias, semínimas ou tercinas, para quando várias notas repetidas foram ouvidas como uma só. As partes contam do início da nota, ficam todas selecionadas e, se sobrar um pedaço, a última é mais curta. Clique em uma pausa, ou em um compasso sem notas, e use **Adicionar nota** para pôr uma nota ali, igual à anterior e com a **Duração** escolhida. Em **Técnica** ficam **Ligada** (*hammer-on* ou *pull-off*), **Slide**, **Slap**, **Pop** e **Nota morta**: a que vale para a nota aparece destacada, e outro clique a remove. Ligada e slide saem da nota anterior, que precisa estar encostada e ter outra altura. O app descobre sozinho se é para cima ou para baixo e, se preciso, leva a nota para a corda da anterior. A tecla `T` troca uma pela outra, porque as duas soam parecidas, sem mexer na altura, no tempo nem no lugar; com várias notas, troca cada uma, e aparece também um botão com duas setas. Marcar ou trocar a técnica não confirma a dúvida. **+ Nota**, no grupo **Nota**, põe outra nota tocada ao mesmo tempo: a oitava, a 5ª ou a 10ª da mais grave, ou a corda e a casa que você escolher, uma nota por corda. Depois, cada uma tem a própria altura, o próprio lugar e um **×** para sair do conjunto. Com **Ctrl + clique** você seleciona várias notas, uma a uma, e com **Shift + clique**, todas até a nota clicada; as mudanças valem para todas de uma vez. A **lixeira** apaga a nota (`Delete`) ou o compasso. **Apagar compasso** (`Shift + Delete`) tira da música os compassos do que está selecionado, e os seguintes vêm para o lugar; uma parte que perde o primeiro compasso passa a começar no seguinte. A gravação pula o mesmo trecho e continua junto da tab. O loop, a parte em revisão e a parte copiada acompanham a mudança, e **Desfazer** os traz de volta. **Ctrl + C** copia as notas selecionadas e **Ctrl + V** (ou **Colar**) as cola a partir da nota ou pausa em que você clicar, no lugar do que houver ali. **Está certa** confirma a nota e leva à próxima marcada, **Pular** vai para ela sem confirmar (em uma nota sem marca, o botão é **Ir para a dúvida**), **Ouvir trecho** repete o compasso e **Desfazer** volta cada mudança. Pelo teclado: `Enter` confirma a nota e vai para a próxima dúvida (ou adiciona a nota, em uma pausa), `↑` e `↓` mudam meio tom (com `Shift`, uma oitava), `←` e `→` movem a nota um **Passo**, `T` troca ligada por slide, `Delete` apaga e `Ctrl + Z` desfaz. Nas músicas transcritas, o canal **Gravação** do mixer toca o seu baixo junto da tab, também em outros BPMs, sem mudar a afinação.
- **Tocar de um compasso:** passe o mouse no número dele, que vira um botão de tocar.
- **Menu do botão direito:** na partitura, clique com o botão direito (ou segure o dedo) em um compasso para tocar dali, repetir só ele ou dar um nome ao trecho escolhido. Em **Corrigir notas**, sobre uma nota ou pausa, o menu traz o que mais se usa na revisão: confirmar, ouvir, técnica, juntar, dividir, copiar, colar e apagar. Se a nota for uma das selecionadas, vale para todas; no resto do compasso, o menu tem **Apagar compasso**. Na faixa de partes, o menu de uma parte traz tudo o que se faz com ela, sem precisar clicar nela antes, e o de um trecho sem nome serve para marcá-lo ou colar uma parte ali. `Shift + F10` abre o menu da nota selecionada, as setas escolhem e `Esc` fecha.
- **Partes da música:** na página Praticar, a faixa acima da partitura mostra as partes, cada nome com sua cor. Clique em uma para repetir só ela, e de novo para voltar à música toda. A faixa acompanha a rolagem, no topo da página; com pouco espaço na tela, fica no lugar dela. Com uma parte escolhida, **Ações da parte** reúne o que se faz com ela, como no botão direito.
  - **Marcar (servidor dev):** escolha o trecho com um clique no primeiro e outro no último compasso, abra **Marcar … como parte** e escolha um nome, como A, B ou Refrão, ou escreva outro. **Desfazer** ou `Ctrl + Z` volta a última mudança. Em **Corrigir notas**, selecione notas do primeiro ao último compasso com `Shift` + clique. A parte vai até onde você marcou; se tomar compassos de outra, a outra encolhe. **Renomear** e **Desmarcar** não mexem nas notas. Nos estilos com bateria, um prato soa no início de cada parte.
  - **Copiar parte (servidor dev):** clique na parte, em **Ações da parte → Copiar parte** e no compasso onde ela deve começar; depois, em **Colar**. As notas dela entram no lugar das que estavam ali, sem empurrar os outros compassos, e o trecho fica registrado como a mesma parte. Dá para colar quantas vezes quiser, e também pelo botão direito, no compasso.
  - **Corrigir uma parte:** **Corrigir só esta parte** leva à primeira dúvida dela, e **Pular** e `Enter` não saem dali até as dúvidas acabarem; **Só a parte …**, no painel, volta à música toda. **Selecionar notas** seleciona a parte inteira, para mudar tudo de uma vez.
  - **Aplicar às outras partes:** trechos com o mesmo nome são repetições da mesma parte. Corrija uma delas e use **Aplicar às outras partes** para copiar as notas para as demais. Antes de gravar, o app lista os compassos que mudam: passe o mouse para ver como estão e como ficam, e desligue os que devem continuar diferentes. As dúvidas vão junto, mas uma nota igual já conferida em um dos dois lugares fica conferida. Se um compasso vizinho perder o ataque de uma nota que vinha segurada, ela ganha um ataque e uma marca de dúvida. **Desfazer** volta tudo.
- **Avaliar (baixo):** ligue o baixo na interface de áudio, clique em **Avaliar** na página Praticar e toque com o clique.
  - Cada nota fica verde (certa), amarela (adiantada ou atrasada) ou vermelha (errada, incompleta ou faltando), com um sinal além da cor. No fim, o resultado mostra a precisão, a tendência de adiantar ou atrasar, os compassos mais fracos e cada erro.
  - Se uma nota escrita como ligada ou *slide* foi tocada de novo com a mão direita, o resultado avisa, **sem baixar a precisão**. O app não distingue uma ligada de um *slide*.
  - Quando duas notas são tocadas juntas, o app procura as duas e diz qual faltou. Se a mais aguda for a oitava da outra, ela se esconde no som, e você fica com o benefício da dúvida. Em acordes de três notas ou mais, só a mais grave é conferida.
  - **Treinar o que errei** repete só os compassos fracos: começa em 70% do BPM, acelera quando a volta sai com 90% ou mais de acerto e desacelera abaixo de 60%.
  - **Ouça a si mesmo por fora do app**, pelo monitor direto da interface ou pelo amplificador: ele não devolve o som do seu baixo. **Use fones**, para o microfone não captar o clique e a bateria como se fossem notas suas. Estas dicas aparecem até a primeira avaliação, e depois no botão **?**.
  - **Antes da primeira vez, use Calibrar**, que mede o atraso do som no seu aparelho. Ao trocar de fone, de caixa ou de entrada, o app pede para calibrar de novo. Entrada, tolerância e sensibilidade ficam no botão de ajustes ao lado.
  - Um resultado que saiu errado pode ser tirado do progresso com **Descartar**, na hora ou depois, em **Progresso → Ver avaliações**.
  - Limites: a duração das notas não é avaliada, e *slap* e *pop* contam como notas normais. Ligadas e notas juntas só foram testadas com um baixo simulado. Em *slides* e *hammer-ons* o tempo é medido com mais folga. O som não é gravado nem sai do computador.
- **Deletar com volta:** depois de deletar um estudo, o aviso oferece **Desfazer** por 10 segundos, e o arquivo volta idêntico.
- **Memória de cada estudo:** BPM, loop, rampa e mixer voltam como você deixou. O app também registra cada sessão de prática, com data, duração e o maior BPM mantido por 4 compassos seguidos. Tudo fica em `data/progress.json`, igual em qualquer navegador deste computador; sem o servidor local, fica no navegador até ele voltar. Um estudo criado pelo app com o nome de um apagado começa sem os ajustes e o favorito dele, mas mantém o histórico de prática.
- **Scaffolding Progressivo (camadas ligáveis/desligáveis com persistência):**
  - Tudo fica no menu `Exibir`, no cabeçalho de Praticar e do Toque Livre. Ele só oferece o que muda alguma coisa na música aberta: sem acordes, por exemplo, não há cifras nem graus para ligar.
  - **Painéis:** `Partitura` (Clave de Fá `8vb`), `Tablatura` e `Braço` interativo (teclado, no piano).
  - **Notas:** cifras e dicas por compasso, funções harmônicas, nomes das notas, graus / intervalos (`R`, `b3`, `3`, `5`, `b7`, `7`) e dedilhado (`1–4`).
  - **Braço:** quais notas do acorde aparecem (a tétrade, até você escolher outras), em que região e com que rótulos.
- **Partitura & Tablatura (VexFlow SVG):**
  - Transposição visual automática `+1 oitava` (`8vb`) para contrabaixo.
  - Rolagem automática: a página acompanha a música e mostra a próxima linha no último compasso da atual.
  - Cursor de reprodução sincronizado em tempo real e seleção de loop `A → B` clicando no primeiro e no último compasso do trecho (`Shift` + clique muda o fim).
  - Em `mode: backing`, exibe grade de acordes (*chord chart*) interativa com marcação de tempos ao vivo.
- **Exportar PDF:**
  - Na página Praticar, **Exportar PDF**, no menu `⋯`, monta o estudo inteiro em folhas A4, com fundo branco em qualquer tema, e abre a impressão do navegador. Escolha **Salvar como PDF** no destino.
  - Sai o que estiver ligado em `Partitura`, `Tablatura` e no menu `Exibir`, com a dica de cada compasso. Sem notas escritas, sai a grade de acordes. O braço não é impresso.
- **Braço Interativo do Baixo (SVG 2 camadas):**
  - Na página Praticar, fica preso acima da barra de reprodução, abaixo da partitura. No celular e em janelas baixas, vem depois da partitura, sem ficar preso.
  - 4 ou 5 cordas (`G` no topo → `B`/`E` embaixo), casas `0–20` com marcações de escala.
  - **Camada de fundo:** mapa do acorde/escala do compasso atual colorido por função harmônica, com filtro por região do braço (`Todas`, `Auto`, `0–5`, `4–9`, `7–12`, `12–17`) e seletor de rótulo (`Auto` / `Grau` / `Nota`).
  - **Camada de frente:** destaca a casa exata tocada no instante + dedo da mão esquerda.
  - **Legenda:** só as cores que a música usa. Sem acordes, ela não cita tônica, 3ª, 5ª, 7ª nem escala.
- **Sistema de Temas via Design Tokens:**
  - Zero cores *hardcoded* nos componentes, SVG do braço ou VexFlow.
  - 9 temas prontos: seis escuros (**Vaporwave Dark**, o padrão, em que o turquesa fica só para as ações e para o que está soando, Jazz Club, Studio Slate, Bossa Forest, Midnight Ocean e **Estante**, com a partitura em uma folha clara) e três claros (Light Paper, Real Book Vintage e Nord Frost), com troca instantânea no menu do topo e persistência em `localStorage`.
- **Motor de Áudio & Ferramentas de Prática:**
  - Scheduler Web Audio com *lookahead* preciso e sincronização visual via `requestAnimationFrame`.
  - Timbres SoundFont via `smplr` (baixo, guitarra, violão, piano e Rhodes) com **fallback sintetizado offline** automático (baixo com fundamental firme até `B0`, Rhodes/Violão e bateria sintetizada). Se a internet voltar, os timbres são buscados de novo no próximo play.
  - **Mixer:** volume + *Mute* independentes para **Instrumento**, **Harmonia** (Rhodes/Violão), **Ritmo** (bateria/metrônomo) e, nas músicas transcritas, **Gravação**. Só aparecem os canais que a música tem.
  - **Ferramentas de treino:** atalho `Espaço` (Play/Pause; `Shift + Espaço` pula a contagem), controle de BPM (40%–150%) e **Loop de compassos** sempre à mão (com a música inteira, ele diz **música toda**, e um clique mostra os compassos para escolher); no painel `Andamento`, **Contagem inicial (*count-in*)** de 1 compasso, **Velocidade** (metade ou dobro do tempo), modo de ritmo e **Rampa de BPM** (`+N BPM` automático a cada volta do loop até o alvo).
- **Treino de ouvido:**
  - Seis exercícios: **Intervalos** (subindo, descendo e juntos), **Graus no tom**, **Acordes**, **Progressões** de quatro acordes, **Tirar de ouvido**, em que você responde a uma frase curta no braço ou no teclado, e **Ritmo**.
  - Em **Ritmo**, soam quatro cliques de contagem e um compasso de 4/4, com o clique junto. Monte o que ouviu, um tempo de cada vez, escolhendo entre as figuras escritas: de semínimas e colcheias até contratempos, tercinas e síncopes. **Ouvir o que montei** toca a sua resposta antes de confirmar.
  - Cada rodada tem 10 perguntas. Ao errar, você ouve a sua resposta e depois a certa, e vê as duas no instrumento ou, no ritmo e nas progressões, lado a lado. Se errou uma frase, o número em cada nota diz a ordem dela. Clique em qualquer outra opção para comparar o som.
  - **Rodada do dia** mistura os seis exercícios e dá preferência ao que está na hora de rever.
  - O que você erra volta na mesma rodada e no dia seguinte; o que acerta volta em 1, 3, 7, 14 e 30 dias.
  - Itens novos entram com 85% de acerto nas últimas 20 respostas. Para pular etapas, escolha o nível à mão: ir bem nele também sobe o nível automático.
  - **Evolução** mostra o acerto em cada item, quando ele volta e o que você mais confunde.
  - Em **Ajustes** ficam o instrumento, o timbre e o jeito de tocar os acordes. Atalhos: `1` a `=` respondem, `R` repete, `D` toca devagar, `F` deixa só a nota ou só o baixo, ou tira a contagem do ritmo, `Backspace` desfaz e `Enter` segue.
- **Toque Livre (`LiveLab` — laboratório ao vivo):**
  - Não depende de estudo ou track selecionada: a progressão existe só em memória até você clicar em **Salvar**, que grava em `data/studies/` o que está tocando (acordes, tom, estilo, BPM atual, count-in e viradas), sem sobrescrever arquivos existentes. A progressão, o BPM, o loop, a rampa e o mixer continuam lá quando você vai a outra página e volta.
  - O painel ao lado tem os 12 tons, **Gerar progressão** e uma lista para cada escolha. O que se ajusta uma vez fica recolhido, com o valor atual à vista: **Som e instrumento** e **Editar cifras**.
  - Progressões prontas por categoria (campos, linhas e marchas modulantes, blues, jazz e bossa, grooves), editor livre de cifras, 4 ou 5 cordas, cama harmônica, fórmula de compasso, baixo-guia e cópia do YAML. O baixo-guia começa pelo baixo escrito quando ele não é a tônica: em `G/B`, por Si.
  - Em cada compasso, a grade mostra a cifra, o grau e as notas que a cama harmônica toca, da mais grave para a mais aguda (ex.: `Mi Sol Dó`). **Exibir → Função, escala e inversão** acrescenta a função no tom, a escala e a posição do acorde (ex.: `Tônica`, `C jônio`, `1ª inversão`). Em **Som e instrumento → Posição dos acordes**, escolha entre a automática, que fica perto do acorde anterior, a fundamental e as três inversões. A tríade não tem 3ª inversão e toca na fundamental. O baixo não muda: com ele na tônica, o conjunto ainda soa na fundamental, então silencie-o ou escreva `C/E` para ouvir a inversão.
  - **Comparar acordes:** clique com o botão direito em um compasso da grade e em **Comparar … com…**. As opções vêm em abas: escolha um acorde do tom, um emprestado ou uma dominante, ou escreva outra cifra. Para ficar na mesma tônica, há **Outra cor** (`C7`, `Csus4`, `Cm`…), **Outro baixo** (`C/E`, `C/G`), que inverte o conjunto todo, e **Outra posição**, que muda só a cama. Entre as duas versões e as opções, uma linha diz o que muda: `Nota do baixo: Dó → Lá. Cama: Sol → Lá; ficam Dó e Mi.` A música toca a versão A (a original) em uma volta e a B na seguinte; clique em uma delas para ficar só nela, ou desligue **Só a passagem** para ouvir a progressão inteira, e não apenas o acorde com os vizinhos. Os outros acordes soam iguais nas duas versões; no *walking*, só muda também a nota que leva ao acorde trocado. Ao comparar com outro acorde, o baixo-guia toca as tônicas se estiver desligado. **Ficar com** põe a troca na progressão, em que os acordes seguintes voltam a se acomodar ao anterior, e fechar volta à original. Até lá, a progressão não evolui e **Salvar** guarda a A.
  - Gera progressões na hora (botão ou tecla `G`); durante a reprodução, a nova entra no fim da volta, ou imediatamente com **Entrar agora**.
  - Motor de harmonia funcional: sorteia progressões consagradas com peso maior para as mais comuns, separadas em diatônico, intermediário e jazz, ajustadas pelo estilo e pela conexão com o acorde anterior. O vocabulário e os pesos ficam em `packages/core/src/importers/harmony-vocabulary.ts`.
  - Ao fechar o loop pode repetir, trazer uma nova progressão, subir um semitom ou andar em ciclo de 4ªs, a cada 1, 2 ou 4 voltas.

- **Gerar estudo com IA (servidor dev):**
  - Descreva o estudo na Biblioteca, em **Gerar estudo com IA**; a IA escreve o `.epart.yaml` com base nos guias do instrumento escolhido, o validador devolve erros e avisos de ergonomia para correção (até 3 tentativas) e o resultado é salvo em `data/studies/` e aberto.
  - A chamada parte do servidor local, então a credencial nunca chega ao navegador. O uso é cobrado na sua conta do serviço de IA.

- **Conversar com a IA sobre um estudo (servidor dev):**
  - Em **Editar com IA**, no menu `⋯` da página Praticar, tire dúvidas ou peça mudanças no estudo aberto. Selecione compassos na partitura para alterar só eles; o resto do arquivo fica intacto.
  - Cada alteração é validada, gravada no arquivo e pode ser desfeita na conversa. Se o arquivo mudar enquanto a IA responde, nada é sobrescrito.

### 4. Base de Conhecimento Modular (`knowledge/`)
Guias curtos e acionáveis consultados por agentes de IA antes de gerar ou adaptar estudos:
- [dsl-spec.md](knowledge/dsl-spec.md) — referência rápida da sintaxe `.epart.yaml`, comum a todos os instrumentos.
- [harmony.md](knowledge/harmony.md) — harmonia funcional: tensões, preparações, diminutos, empréstimo modal, linhas e marchas; também comum a todos.

**Contrabaixo**
- [instrument.md](knowledge/bass/instrument.md) — afinações, mapeamento do braço, ergonomia e uso estratégico da corda `B`.
- [harmony-and-shapes.md](knowledge/bass/harmony-and-shapes.md) — campos harmônicos, tríades/tétrades, escalas e conexões por região.
- [technique-drills.md](knowledge/bass/technique-drills.md) — independência, saltos de cordas, mão direita, abafamento e rampa de velocidade.
- [grooves-and-styles.md](knowledge/bass/grooves-and-styles.md) — vocabulário de Pop/Rock, Funk, Bossa/MPB, Jazz e Ballad.

**Guitarra e violão**
- [instrument.md](knowledge/guitar/instrument.md) — afinação, mapa do braço e ergonomia.
- [chords-and-techniques.md](knowledge/guitar/chords-and-techniques.md) — acordes abertos, pestanas, tétrades, dedilhado e levadas.

**Piano**
- [instrument.md](knowledge/piano/instrument.md) — escrita a duas mãos, registros e dedilhado.
- [harmony-and-patterns.md](knowledge/piano/harmony-and-patterns.md) — condução de vozes, tétrades e padrões da mão esquerda.

---

## Pré-requisitos

- **Node.js** `>= 20` (testado em Node 22)
- **npm** `>= 10` (usa *npm workspaces* nativo)

---

## Instalação e Compilação

```bash
# 1. Instalar dependências de todos os workspaces
npm install

# 2. Compilar @epart/core, @epart/cli e @epart/web
npm run build
```

---

## Como Executar

### Iniciar o Estúdio Web (modo desenvolvimento com hot-reload)

```bash
npm run dev
```

Abra o endereço exibido pelo Vite (por padrão **`http://localhost:5173`**).

- Os estudos da pasta `data/studies/` aparecem automaticamente na **Biblioteca**.
- Qualquer edição em `data/studies/*.epart.yaml` recarrega a partitura e o braço automaticamente sem precisar atualizar a página.
- Clique em **`Toque Livre`** para improvisar sobre progressões geradas na hora e salvar as que quiser guardar.
- Pressione **`Espaço`** para iniciar/pausar a reprodução.

Para usar a IA, copie `.env.example` para `.env` na raiz do projeto e preencha a chave:

```ini
AI_API_KEY=sua-chave
```

O `.env` é ignorado pelo git e só é lido pelo servidor local, que reinicia sozinho quando o arquivo muda. Uma variável de mesmo nome já definida no terminal ou no sistema tem prioridade sobre ele.

O padrão é a DeepSeek. Qualquer serviço compatível com o protocolo *chat completions* funciona; basta apontar para ele:

| Variável | Padrão | Para que serve |
| --- | --- | --- |
| `AI_API_KEY` | — | Chave do serviço (obrigatória) |
| `AI_BASE_URL` | `https://api.deepseek.com` | Endereço da API, sem `/chat/completions` |
| `AI_MODEL` | `deepseek-flash` | Modelo usado |
| `AI_EFFORT` | `low` (só na DeepSeek) | Esforço usado quando a interface está em **Padrão**: `none`, `low`, `high` ou `max` |

O campo **Esforço da IA**, no gerador e na conversa, define quanto o modelo pensa antes de responder. Quanto maior, mais demorado; em `high` pode levar minutos. A escolha vale para os dois e fica salva no navegador.

### Instalar o transcritor (opcional)

Só é preciso para **Transcrever gravação**. Exige o **Python 3.11** e ocupa cerca de 500 MB em `tools/transcribe/.venv/`:

```bash
npm run transcribe:setup
```

Se a instalação parar no meio, rode o comando de novo: até ela terminar, o app continua pedindo para instalar.

### Usar a CLI `epart`

> Certifique-se de ter rodado `npm run build` ao menos uma vez para gerar `packages/cli/dist/index.js`. Rode os comandos na pasta do projeto; se o `npx` não achar o `epart`, rode `npm install` de novo.

```bash
# Validar todos os estudos da pasta data/studies/
npx epart validate data/studies/

# Validar um arquivo específico com saída em JSON (ideal para agentes de IA)
npx epart validate data/studies/meu-ii-v-i.epart.yaml --json

# Exibir resumo detalhado (extensão de notas, casas, cordas, acordes, duração)
npx epart info data/studies/meu-ii-v-i.epart.yaml

# Gerar um backing a partir de uma cifra e salvar diretamente em data/studies/
npx epart from-chords "| Dm7 | G7 | Cmaj7 | A7 |" --key C --instrument bass_5_beadg --style bossa --comp rhodes --tempo 92 --out data/studies/meu-ii-v-i.epart.yaml

# Inspecionar um arquivo MIDI para extrair faixas, acordes estimados e linha de baixo
npx epart midi-inspect caminho/para/musica.mid
npx epart midi-inspect caminho/para/musica.mid --track 1 --max-measures 16 --json
```

> `npm run epart -- …` também funciona, menos no PowerShell: ele não repassa o `--`, e o npm fica com as opções. Além disso, o npm escreve um cabeçalho antes da saída, o que atrapalha quem vai ler o JSON.

### Rodar Testes Automatizados

```bash
# Execução única (Vitest)
npm test

# No navegador, com um baixo simulado (precisa do Chrome instalado e de `npm run build` antes)
npm run test:e2e

# Modo watch durante desenvolvimento
npm run test:watch
```

### Preview da Build de Produção

```bash
npm run build
npm run preview -w @epart/web
```

> Nota: o botão **Salvar** e o *hot-reload* utilizam o middleware de desenvolvimento do Vite (`npm run dev`). Na build estática (`preview`), o aplicativo funciona integralmente com os estudos empacotados e o botão **"Copiar `.epart.yaml`"**.

---

## Seus Dados (`data/`)

Os estudos, as *backing tracks* e o progresso são pessoais: ficam só no seu computador, na pasta `data/`, que o git ignora.

| Caminho | Conteúdo |
| --- | --- |
| `data/studies/` | Estudos e *backing tracks* (`.epart.yaml`) |
| `data/repertoire/` | Músicas do Repertório (`.epart.yaml`) e as gravações de onde vieram (`.wav`) |
| `data/ear.json` | Rodadas do treino de ouvido |
| `data/progress.json` | Sessões de prática com data, resultado das avaliações, favoritos e ajustes de cada estudo |

- **Backup:** copie a pasta `data/` para um lugar seguro, como um drive na nuvem. O git não guarda mais versões desses arquivos.
- **Gravações:** deletar uma música não apaga o `.wav` dela; apague-o na pasta se quiser liberar espaço.
- **Instalação nova:** a pasta é criada por `npm run dev` e começa vazia. Crie estudos com a IA, com o **Toque Livre** ou com `epart from-chords`.

---

## Estrutura do Repositório

```text
e-partitura/
├── package.json                  # npm workspaces + scripts raiz (dev, build, test, epart)
├── tsconfig.base.json            # Configuração TypeScript compartilhada
├── vitest.config.ts              # Configuração global de testes (Vitest)
├── docs/
│   ├── ARCHITECTURE.md           # Documentação descritiva da arquitetura do sistema
│   ├── SPEC.md                   # Especificação de produto, DSL e visão de longo prazo
│   ├── IDEIAS.md                 # Ideias para o futuro
│   └── IMPLEMENTATION_PLAN.md    # Plano incremental de implementação (Fase 1)
├── knowledge/
│   ├── dsl-spec.md               # Sintaxe comum a todos os instrumentos
│   ├── bass/                     # Guias de contrabaixo
│   ├── guitar/                   # Guias de guitarra e violão
│   └── piano/                    # Guias de piano
├── data/                         # Pessoal, fora do git: studies/, repertoire/ (com hot-reload) e progress.json
├── packages/
│   ├── core/                     # @epart/core — DSL, teoria, validador, backing, importadores
│   └── cli/                      # @epart/cli  — binário `epart` (validate, from-chords, midi-inspect, info)
├── tools/
│   └── transcribe/               # Transcritor de gravações em Python (opcional)
└── apps/
    └── web/                      # @epart/web  — Estúdio React + Vite + VexFlow + Fretboard SVG + Áudio
```

---

## Documentação Adicional

- **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — Arquitetura técnica detalhada, diagramas de fluxo, responsabilidades de cada módulo, motor de áudio, temas e extensibilidade.
- **[docs/SPEC.md](docs/SPEC.md)** — Visão de produto, especificação da DSL `.epart.yaml` e estratégia Fase 1 → Fase 2.
- **[docs/IDEIAS.md](docs/IDEIAS.md)** — Ideias para o futuro, ainda não decididas.
- **[docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)** — Etapas executadas na Fase 1 e preparação para a Fase 2.

---

## Roadmap

- **Fase 1 (Concluída):** Núcleo musical (`@epart/core`), CLI (`@epart/cli`), importadores de cifra/MIDI, base de conhecimento `knowledge/bass/`, Estúdio Web com hot-reload, VexFlow, braço SVG interativo, sistema de temas, motor de áudio/mixer/rampa de BPM e Toque Livre (`LiveLab`).
- **Fase 2 (Concluída):** Geração de estudos com IA, chat e edição por compasso no navegador, com o validador em loop fechado; guitarra, violão e piano.
- **Repertório (Concluído):** página de músicas, transcrição de gravações de baixo, revisão das notas e gravação tocando junto da tab.
- **Avaliação (Concluída):** o app ouve o baixo, mostra o que saiu certo ou errado e treina os compassos fracos.
- **Treino de ouvido (Concluído):** seis exercícios com níveis e revisão ao longo dos dias.
