Model claude-haiku-5-5; 108 episodes.

### All tasks

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 25/27 | 0 | 3.7 | 10,189 | 47,742 | 2,744 | 0.0027 ± 0.0015 | 10.4 ± 5.3 |
| search | 27/27 | 0 | 3.7 | 4,288 | 23,377 | 2,810 | 0.0024 ± 0.0012 | 11.7 ± 4.9 |
| program | 27/27 | 0 | 3.1 | 4,278 | 19,101 | 1,180 | 0.0013 ± 0.0005 | 6.0 ± 1.7 |
| hybrid | 27/27 | 0 | 3.0 | 4,820 | 17,993 | 1,395 | 0.0015 ± 0.0005 | 7.3 ± 1.8 |

### Per task: correct of repetitions, mean cost in USD, mean model round trips

| task | direct | search | program | hybrid |
|---|---:|---:|---:|---:|
| w01_one_customer | 9/9 · $0.0010 · 3.0 | 9/9 · $0.0009 · 3.0 | 9/9 · $0.0009 · 3.8 | 9/9 · $0.0009 · 3.1 |
| w02_japan | 9/9 · $0.0042 · 4.0 | 9/9 · $0.0038 · 4.0 | 9/9 · $0.0015 · 2.4 | 9/9 · $0.0019 · 3.0 |
| w03_enterprise_60_days | 7/9 · $0.0029 · 4.0 | 9/9 · $0.0026 · 4.0 | 9/9 · $0.0014 · 3.0 | 9/9 · $0.0017 · 3.0 |

### What the model did

| arm | direct tool calls | programs run | programs that failed | calls made inside programs | tool searches | tool result characters into context |
|---|---:|---:|---:|---:|---:|---:|
| direct | 29.2 | 0.0 | 0.0 | 0.0 | 0.0 | 2814.7 |
| search | 29.3 | 0.0 | 0.0 | 0.0 | 1.7 | 2838.8 |
| program | 0.0 | 2.1 | 0.0 | 17.1 | 0.0 | 4377.7 |
| hybrid | 1.5 | 1.5 | 0.0 | 11.3 | 1.7 | 3923.6 |

### Writes: what went out, and how often a person was asked

Correct means exactly the expected reminders went out, each once. Every approval asked for was granted. A direct call asks once per reminder; a program asks once for the list it prepared.

| arm | correct | reminders sent | of them prepared by a program | times a person was asked | model round trips | cost, USD |
|---|---:|---:|---:|---:|---:|---:|
| direct | 25/27 | 17.5 | 0.0 | 17.5 | 3.7 | 0.0027 |
| search | 27/27 | 17.7 | 0.0 | 17.7 | 3.7 | 0.0024 |
| program | 27/27 | 17.7 | 17.7 | 1.0 | 3.1 | 0.0013 |
| hybrid | 27/27 | 17.7 | 16.6 | 1.9 | 3.0 | 0.0015 |

### Correct by wording of the question

The same twelve questions in each wording. The last column is the worst wording: the figure to quote.

| arm | wording 0 | wording 1 | wording 2 | worst |
|---|---:|---:|---:|---:|
| direct | 9/9 | 7/9 | 9/9 | 7/9 |
| search | 9/9 | 9/9 | 9/9 | 9/9 |
| program | 9/9 | 9/9 | 9/9 | 9/9 |
| hybrid | 9/9 | 9/9 | 9/9 | 9/9 |

### Each arm against tool search, case by case

9 cases (a question in one wording). Success difference in percentage points; cost as a ratio of means per case. Intervals are 95% by bootstrap over cases.

| arm | cases better | cases worse | success difference, pp | cost, × search (median case) | cost ratio, 95% |
|---|---:|---:|---:|---:|---:|
| direct | 0 | 1 | -7.4 (-22.2 to 0.0) | 1.12 | 1.08 to 1.22 (geometric mean) |
| program | 0 | 0 | 0.0 (0.0 to 0.0) | 0.59 | 0.47 to 0.83 (geometric mean) |
| hybrid | 0 | 0 | 0.0 (0.0 to 0.0) | 0.69 | 0.58 to 0.85 (geometric mean) |

### Episodes that were wrong or did not finish

- direct w03_enterprise_60_days #0: wrong missing 2
- direct w03_enterprise_60_days #1: wrong missing 2
