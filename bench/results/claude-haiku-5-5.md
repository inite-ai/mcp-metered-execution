Model claude-haiku-5-5; 144 episodes.

### All tasks

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 35/36 | 0 | 3.3 | 10,003 | 46,504 | 2,611 | 0.0028 ± 0.0029 | 9.9 ± 9.9 |
| search | 36/36 | 0 | 3.3 | 3,420 | 23,293 | 2,783 | 0.0025 ± 0.0028 | 11.4 ± 10.2 |
| program | 36/36 | 0 | 2.0 | 4,035 | 9,737 | 588 | 0.0006 ± 0.0003 | 3.3 ± 1.4 |
| hybrid | 36/36 | 0 | 2.3 | 4,064 | 9,859 | 726 | 0.0007 ± 0.0004 | 4.6 ± 2.1 |

### lookup

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 9/9 | 0 | 2.0 | 9,992 | 20,332 | 119 | 0.0007 ± 0.0006 | 1.5 ± 0.1 |
| search | 9/9 | 0 | 2.0 | 2,687 | 5,049 | 220 | 0.0003 ± 0.0001 | 2.8 ± 0.6 |
| program | 9/9 | 0 | 2.0 | 4,024 | 8,580 | 167 | 0.0004 ± 0.0002 | 2.0 ± 0.4 |
| hybrid | 9/9 | 0 | 2.0 | 3,563 | 6,391 | 210 | 0.0003 ± 0.0001 | 2.4 ± 0.7 |

### fanout

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 23/24 | 0 | 3.8 | 10,007 | 58,167 | 3,825 | 0.0039 ± 0.0031 | 13.9 ± 10.0 |
| search | 24/24 | 0 | 3.9 | 3,779 | 31,984 | 4,030 | 0.0036 ± 0.0029 | 15.5 ± 10.2 |
| program | 24/24 | 0 | 2.0 | 4,039 | 10,253 | 778 | 0.0008 ± 0.0003 | 3.9 ± 1.4 |
| hybrid | 24/24 | 0 | 2.3 | 4,262 | 10,962 | 945 | 0.0009 ± 0.0003 | 5.6 ± 1.8 |

### reading

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 3/3 | 0 | 3.0 | 10,002 | 31,712 | 380 | 0.0010 ± 0.0007 | 2.9 ± 0.2 |
| search | 3/3 | 0 | 3.0 | 2,746 | 8,490 | 503 | 0.0005 ± 0.0002 | 3.5 ± 0.1 |
| program | 3/3 | 0 | 2.0 | 4,034 | 9,071 | 326 | 0.0005 ± 0.0003 | 2.4 ± 0.0 |
| hybrid | 3/3 | 0 | 3.0 | 3,984 | 11,443 | 527 | 0.0007 ± 0.0002 | 3.6 ± 0.1 |

### Per task: correct of repetitions, mean cost in USD, mean model round trips

| task | direct | search | program | hybrid |
|---|---:|---:|---:|---:|
| t01_plan_and_mrr | 3/3 · $0.0006 · 2.0 | 3/3 · $0.0004 · 2.0 | 3/3 · $0.0004 · 2.0 | 3/3 · $0.0004 · 2.0 |
| t02_invoice_due | 3/3 · $0.0007 · 2.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0004 · 2.0 | 3/3 · $0.0003 · 2.0 |
| t03_open_tickets | 3/3 · $0.0007 · 2.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0004 · 2.0 |
| t04_overdue_de | 3/3 · $0.0026 · 3.0 | 3/3 · $0.0022 · 3.0 | 3/3 · $0.0010 · 2.0 | 3/3 · $0.0009 · 2.0 |
| t05_top5_smb_overdue | 2/3 · $0.0077 · 6.0 | 3/3 · $0.0071 · 4.7 | 3/3 · $0.0010 · 2.0 | 3/3 · $0.0010 · 2.3 |
| t06_customers_per_country | 3/3 · $0.0020 · 3.0 | 3/3 · $0.0020 · 4.7 | 3/3 · $0.0005 · 2.0 | 3/3 · $0.0007 · 2.0 |
| t07_urgent_open_scale | 3/3 · $0.0032 · 4.0 | 3/3 · $0.0030 · 4.0 | 3/3 · $0.0009 · 2.0 | 3/3 · $0.0008 · 2.0 |
| t08_most_line_items | 3/3 · $0.0013 · 3.0 | 3/3 · $0.0010 · 3.0 | 3/3 · $0.0006 · 2.0 | 3/3 · $0.0005 · 3.0 |
| t09_days_to_pay_fr | 3/3 · $0.0013 · 3.0 | 3/3 · $0.0014 · 3.0 | 3/3 · $0.0008 · 2.0 | 3/3 · $0.0013 · 2.3 |
| t10_jp_two_overdue | 3/3 · $0.0029 · 3.0 | 3/3 · $0.0025 · 3.0 | 3/3 · $0.0008 · 2.0 | 3/3 · $0.0013 · 3.0 |
| t11_mrr_by_segment | 3/3 · $0.0098 · 5.7 | 3/3 · $0.0094 · 5.7 | 3/3 · $0.0007 · 2.0 | 3/3 · $0.0007 · 2.0 |
| t12_billing_complaint | 3/3 · $0.0010 · 3.0 | 3/3 · $0.0005 · 3.0 | 3/3 · $0.0005 · 2.0 | 3/3 · $0.0007 · 3.0 |

### What the model did

| arm | direct tool calls | programs run | programs that failed | calls made inside programs | tool searches | tool result characters into context |
|---|---:|---:|---:|---:|---:|---:|
| direct | 25.8 | 0.0 | 0.0 | 0.0 | 0.0 | 8723.2 |
| search | 25.8 | 0.0 | 0.0 | 0.0 | 1.3 | 8723.2 |
| program | 0.0 | 1.0 | 0.0 | 25.9 | 0.0 | 1338.8 |
| hybrid | 0.9 | 0.8 | 0.0 | 28.8 | 1.3 | 1284.1 |

### Episodes that were wrong or did not finish

- direct t05_top5_smb_overdue #2: wrong customers
