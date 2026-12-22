# Grooves, Estilos e Relação com a Bateria

Referência de vocabulário estilístico para gerar linhas musicais autênticas em vez de sequências mecânicas.

## 1. Princípio Fundamental: Trave com o Bumbo (*Kick Lock*)

O baixo é a ponte entre harmonia e ritmo. Antes de adicionar notas de passagem, alinhe as notas mais graves/fortes (tônica e 5ª) com o padrão de bumbo do estilo configurado em `backing.style`.

## 2. Vocabulário por Estilo (`backing.style`)

### `pop_rock` (Pop / Rock)
- **Bumbo típico:** tempos `1`, `3` (e `&` do `3` em compassos pares).
- **Fórmulas clássicas:**
  - Colcheias constantes (*driving 8ths*) apoiando a tônica com passagem na 5ª ou oitava no tempo 4.
  - Célula `1` (semínima pontuada `/4.`) + `& do 2` (`/8`) + `3` (`/4`) + passagem (`/8 /8`).
- **Comp recomendado:** `acoustic_guitar` ou `rhodes`.

### `bossa` (Bossa Nova / MPB)
- **Bumbo/Surdo típico:** `1`, `& do 2`, `3`, `& do 4` → célula de baixo clássica: **semínima pontuada + colcheia** (`/4. /8 /4. /8`) alternando **Tônica → 5ª abaixo (ou acima)**.
- **Dica 5 cordas:** use a corda `B` para alternar `Tônica → 5ª grave` com peso quente (ex.: em `Cmaj7`, `C2@E8` → `G1@B8`; em `Dm7`, `D2@A5` → `A1@E5`).
- **Comp recomendado:** `acoustic_guitar` ou `rhodes`.

### `funk` (Funk / Soul)
- **Bumbo típico:** forte no `1` (*on the one!*), síncopes em semicolcheia (`0.75`, `2.5`).
- **Fórmulas clássicas:**
  - Espaços/pausas (`r/16`) e *ghost notes* (`x/16`) são tão importantes quanto as notas soadas.
  - Oitavas, 7ª menor (`b7`) e aproximação cromática antes da tônica.
  - Técnicas úteis: `[.]` (staccato), `[h]` (hammer-on `b7 -> R`), `[S]`/`[P]` (slap/pop).
- **Comp recomendado:** `rhodes`.

### `jazz_swing` (Jazz / Walking Bass)
- **Ritmo base:** semínimas contínuas (`4` notas por compasso em `4/4`) com sensação de swing.
- **Fórmula de Walking Bass (4 tempos):**
  - Tempo 1: **Tônica** (ou nota-alvo forte do acorde).
  - Tempos 2 e 3: **Notas do acorde** (3ª, 5ª) ou passagem escalar.
  - Tempo 4: **Nota de aproximação** (1 semitom acima ou abaixo, ou 5ª dominante) conduzindo à tônica do próximo compasso.
- **Comp recomendado:** `rhodes`.

### `ballad` (Balada)
- **Ritmo base:** notas longas (`/2`, `/4.`), espaço generoso e aproximações suaves com *slides* (`[/]`, `[\]`).
- **Foco:** sustentação limpa, conexão melódica entre acordes e dinâmica controlada.
- **Comp recomendado:** `rhodes` ou `acoustic_guitar`.

### Outros estilos
- **`rock`** — bumbo dobrado (`1`, `& do 1`, `3`, `& do 3`): tônica em colcheias firmes.
- **`samba`** — surdo forte nos tempos `2` e `4`: tônica e 5ª com antecipações em semicolcheia.
- **`soul_motown`** — linhas melódicas e sincopadas com notas do acorde e cromatismos.
- **`reggae`** — frases graves e curtas, com muito espaço; evite preencher todos os tempos.
- **`blues_shuffle`** — tônica, 3ª, 5ª e 6ª em semínimas ou colcheias tercinadas (`/8t`).
- **`slow_blues_6_8`** — use `time: 6/8` (soma `3.0`) e pense em dois pulsos por compasso.

### `metronome_only` (Estudo Técnico / Leitura)
- Ideal para drills de velocidade, independência e leitura pura na clave de fá sem distração harmônica.
