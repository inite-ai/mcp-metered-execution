Model claude-haiku-5-5; 144 episodes.

### All tasks

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 36/36 | 0 | 3.4 | 1,553 | 21,465 | 2,444 | 0.0021 ± 0.0027 | 10.1 ± 9.5 |
| search | 35/36 | 0 | 3.3 | 2,971 | 21,604 | 2,640 | 0.0024 ± 0.0027 | 11.0 ± 9.4 |
| program | 36/36 | 0 | 2.1 | 1,413 | 4,653 | 612 | 0.0005 ± 0.0003 | 3.7 ± 1.4 |
| hybrid | 36/36 | 0 | 2.2 | 3,812 | 8,804 | 716 | 0.0007 ± 0.0004 | 4.7 ± 1.5 |

### lookup

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 9/9 | 0 | 2.0 | 1,542 | 3,431 | 119 | 0.0002 ± 0.0001 | 2.5 ± 0.4 |
| search | 9/9 | 0 | 2.0 | 2,568 | 4,820 | 234 | 0.0003 ± 0.0001 | 2.7 ± 0.3 |
| program | 9/9 | 0 | 2.0 | 1,402 | 3,535 | 206 | 0.0003 ± 0.0001 | 2.2 ± 0.3 |
| hybrid | 9/9 | 0 | 2.0 | 3,465 | 6,194 | 208 | 0.0003 ± 0.0001 | 2.7 ± 0.2 |

### fanout

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 24/24 | 0 | 4.0 | 1,557 | 30,111 | 3,573 | 0.0031 ± 0.0029 | 13.7 ± 9.8 |
| search | 23/24 | 0 | 3.8 | 3,146 | 29,523 | 3,808 | 0.0034 ± 0.0028 | 14.9 ± 9.4 |
| program | 24/24 | 0 | 2.1 | 1,417 | 5,175 | 794 | 0.0006 ± 0.0002 | 4.3 ± 1.1 |
| hybrid | 24/24 | 0 | 2.2 | 3,967 | 9,602 | 939 | 0.0009 ± 0.0003 | 5.5 ± 1.1 |

### reading

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 3/3 | 0 | 3.0 | 1,552 | 6,390 | 389 | 0.0004 ± 0.0001 | 3.8 ± 0.2 |
| search | 3/3 | 0 | 3.0 | 2,783 | 8,609 | 513 | 0.0006 ± 0.0001 | 4.4 ± 0.3 |
| program | 3/3 | 0 | 2.0 | 1,412 | 3,827 | 372 | 0.0003 ± 0.0001 | 3.0 ± 0.2 |
| hybrid | 3/3 | 0 | 3.0 | 3,612 | 10,248 | 458 | 0.0006 ± 0.0001 | 4.1 ± 0.1 |

### Per task: correct of repetitions, mean cost in USD, mean model round trips

| task | direct | search | program | hybrid |
|---|---:|---:|---:|---:|
| t01_plan_and_mrr | 3/3 · $0.0002 · 2.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0002 · 2.0 | 3/3 · $0.0004 · 2.0 |
| t02_invoice_due | 3/3 · $0.0002 · 2.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0003 · 2.0 |
| t03_open_tickets | 3/3 · $0.0002 · 2.0 | 3/3 · $0.0004 · 2.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0004 · 2.0 |
| t04_overdue_de | 3/3 · $0.0017 · 3.0 | 2/3 · $0.0024 · 3.0 | 3/3 · $0.0008 · 2.3 | 3/3 · $0.0008 · 2.0 |
| t05_top5_smb_overdue | 3/3 · $0.0060 · 5.7 | 3/3 · $0.0067 · 6.0 | 3/3 · $0.0008 · 2.3 | 3/3 · $0.0011 · 2.0 |
| t06_customers_per_country | 3/3 · $0.0015 · 3.0 | 3/3 · $0.0016 · 3.0 | 3/3 · $0.0004 · 2.0 | 3/3 · $0.0005 · 2.0 |
| t07_urgent_open_scale | 3/3 · $0.0025 · 4.0 | 3/3 · $0.0029 · 4.0 | 3/3 · $0.0007 · 2.0 | 3/3 · $0.0010 · 2.0 |
| t08_most_line_items | 3/3 · $0.0006 · 3.0 | 3/3 · $0.0008 · 3.0 | 3/3 · $0.0004 · 2.0 | 3/3 · $0.0006 · 3.0 |
| t09_days_to_pay_fr | 3/3 · $0.0011 · 3.0 | 3/3 · $0.0013 · 3.0 | 3/3 · $0.0007 · 2.0 | 3/3 · $0.0013 · 2.0 |
| t10_jp_two_overdue | 3/3 · $0.0020 · 3.0 | 3/3 · $0.0025 · 3.0 | 3/3 · $0.0006 · 2.0 | 3/3 · $0.0010 · 2.3 |
| t11_mrr_by_segment | 3/3 · $0.0093 · 7.3 | 3/3 · $0.0090 · 5.7 | 3/3 · $0.0008 · 2.3 | 3/3 · $0.0007 · 2.3 |
| t12_billing_complaint | 3/3 · $0.0004 · 3.0 | 3/3 · $0.0006 · 3.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0006 · 3.0 |

### What the model did

| arm | direct tool calls | programs run | programs that failed | calls made inside programs | tool searches | tool result characters into context |
|---|---:|---:|---:|---:|---:|---:|
| direct | 25.6 | 0.0 | 0.0 | 0.0 | 0.0 | 8719.6 |
| search | 25.8 | 0.0 | 0.0 | 0.0 | 1.3 | 8723.2 |
| program | 0.0 | 1.1 | 0.0 | 26.0 | 0.0 | 1131.8 |
| hybrid | 0.8 | 0.7 | 0.0 | 25.6 | 1.3 | 1204.6 |

### Each arm against tool search, case by case

12 cases (a question in one wording). Success difference in percentage points; cost as a ratio of means per case. Intervals are 95% by bootstrap over cases.

| arm | cases better | cases worse | success difference, pp | cost, × search (median case) | cost ratio, 95% |
|---|---:|---:|---:|---:|---:|
| direct | 1 | 0 | 2.8 (0.0 to 8.3) | 0.83 | 0.62 to 0.83 (geometric mean) |
| program | 1 | 0 | 2.8 (0.0 to 8.3) | 0.45 | 0.23 to 0.51 (geometric mean) |
| hybrid | 1 | 0 | 2.8 (0.0 to 8.3) | 0.73 | 0.29 to 0.71 (geometric mean) |

### Episodes that were wrong or did not finish

- search t04_overdue_de #1: wrong invoices
