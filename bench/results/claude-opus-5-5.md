Model claude-opus-5-5; 144 episodes.

### All tasks

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 35/36 | 0 | 3.9 | 10,003 | 58,014 | 1,996 | 0.0888 ± 0.1050 | 16.6 ± 17.1 |
| search | 34/36 | 0 | 3.8 | 2,857 | 27,808 | 2,104 | 0.0792 ± 0.0943 | 18.1 ± 18.0 |
| program | 36/36 | 0 | 2.0 | 4,035 | 8,869 | 372 | 0.0160 ± 0.0094 | 4.1 ± 1.2 |
| hybrid | 36/36 | 0 | 2.3 | 3,604 | 8,343 | 598 | 0.0207 ± 0.0128 | 6.6 ± 3.0 |

### lookup

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 9/9 | 0 | 2.0 | 9,992 | 20,350 | 138 | 0.0177 ± 0.0218 | 2.8 ± 0.3 |
| search | 9/9 | 0 | 2.0 | 2,558 | 4,768 | 201 | 0.0078 ± 0.0044 | 2.9 ± 0.2 |
| program | 9/9 | 0 | 2.0 | 4,024 | 8,548 | 182 | 0.0110 ± 0.0087 | 2.8 ± 0.5 |
| hybrid | 9/9 | 0 | 2.0 | 3,464 | 6,186 | 203 | 0.0079 ± 0.0054 | 3.6 ± 1.0 |

### fanout

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 23/24 | 0 | 4.7 | 10,007 | 75,421 | 2,885 | 0.1224 ± 0.1139 | 23.1 ± 17.6 |
| search | 22/24 | 0 | 4.5 | 2,999 | 38,910 | 3,016 | 0.1138 ± 0.0989 | 25.4 ± 18.1 |
| program | 24/24 | 0 | 2.0 | 4,039 | 8,968 | 444 | 0.0175 ± 0.0092 | 4.6 ± 1.0 |
| hybrid | 24/24 | 0 | 2.4 | 3,680 | 9,351 | 763 | 0.0259 ± 0.0118 | 7.9 ± 2.7 |

### reading

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 3/3 | 0 | 3.0 | 10,002 | 31,758 | 453 | 0.0329 ± 0.0299 | 5.7 ± 0.3 |
| search | 3/3 | 0 | 3.0 | 2,620 | 8,106 | 521 | 0.0165 ± 0.0078 | 5.7 ± 0.1 |
| program | 3/3 | 0 | 2.0 | 4,034 | 9,040 | 367 | 0.0185 ± 0.0113 | 4.2 ± 0.3 |
| hybrid | 3/3 | 0 | 2.0 | 3,412 | 6,751 | 467 | 0.0173 ± 0.0063 | 5.2 ± 0.0 |

### Per task: correct of repetitions, mean cost in USD, mean model round trips

| task | direct | search | program | hybrid |
|---|---:|---:|---:|---:|
| t01_plan_and_mrr | 3/3 · $0.0065 · 2.0 | 3/3 · $0.0066 · 2.0 | 3/3 · $0.0061 · 2.0 | 3/3 · $0.0048 · 2.0 |
| t02_invoice_due | 3/3 · $0.0232 · 2.0 | 3/3 · $0.0079 · 2.0 | 3/3 · $0.0127 · 2.0 | 3/3 · $0.0093 · 2.0 |
| t03_open_tickets | 3/3 · $0.0235 · 2.0 | 3/3 · $0.0088 · 2.0 | 3/3 · $0.0141 · 2.0 | 3/3 · $0.0097 · 2.0 |
| t04_overdue_de | 3/3 · $0.0722 · 3.0 | 3/3 · $0.0768 · 3.0 | 3/3 · $0.0173 · 2.0 | 3/3 · $0.0304 · 2.0 |
| t05_top5_smb_overdue | 2/3 · $0.2383 · 6.0 | 2/3 · $0.2226 · 7.3 | 3/3 · $0.0242 · 2.0 | 3/3 · $0.0326 · 3.0 |
| t06_customers_per_country | 3/3 · $0.0709 · 5.3 | 3/3 · $0.0576 · 4.0 | 3/3 · $0.0148 · 2.0 | 3/3 · $0.0153 · 2.0 |
| t07_urgent_open_scale | 3/3 · $0.1079 · 4.7 | 3/3 · $0.0930 · 4.7 | 3/3 · $0.0197 · 2.0 | 3/3 · $0.0188 · 2.0 |
| t08_most_line_items | 3/3 · $0.0195 · 3.0 | 3/3 · $0.0218 · 3.0 | 3/3 · $0.0097 · 2.0 | 3/3 · $0.0136 · 2.0 |
| t09_days_to_pay_fr | 3/3 · $0.0320 · 3.0 | 3/3 · $0.0471 · 3.0 | 3/3 · $0.0140 · 2.0 | 3/3 · $0.0269 · 2.3 |
| t10_jp_two_overdue | 3/3 · $0.0800 · 3.3 | 2/3 · $0.0718 · 3.3 | 3/3 · $0.0197 · 2.0 | 3/3 · $0.0235 · 2.0 |
| t11_mrr_by_segment | 3/3 · $0.3585 · 9.3 | 3/3 · $0.3200 · 8.0 | 3/3 · $0.0207 · 2.0 | 3/3 · $0.0464 · 3.7 |
| t12_billing_complaint | 3/3 · $0.0329 · 3.0 | 3/3 · $0.0165 · 3.0 | 3/3 · $0.0185 · 2.0 | 3/3 · $0.0173 · 2.0 |

### What the model did

| arm | direct tool calls | programs run | programs that failed | calls made inside programs | tool searches | tool result characters into context |
|---|---:|---:|---:|---:|---:|---:|
| direct | 25.9 | 0.0 | 0.0 | 0.0 | 0.0 | 8907.8 |
| search | 26.6 | 0.0 | 0.0 | 0.0 | 1.3 | 9644.7 |
| program | 0.0 | 1.0 | 0.0 | 25.7 | 0.0 | 375.8 |
| hybrid | 0.3 | 1.0 | 0.1 | 51.2 | 1.1 | 1102.8 |

### Each arm against tool search, case by case

12 cases (a question in one wording). Success difference in percentage points; cost as a ratio of means per case. Intervals are 95% by bootstrap over cases.

| arm | cases better | cases worse | success difference, pp | cost, × search (median case) | cost ratio, 95% |
|---|---:|---:|---:|---:|---:|
| direct | 1 | 0 | 2.8 (0.0 to 8.3) | 1.12 | 1.01 to 1.64 (geometric mean) |
| program | 2 | 0 | 5.6 (0.0 to 13.9) | 0.30 | 0.22 to 0.69 (geometric mean) |
| hybrid | 2 | 0 | 5.6 (0.0 to 13.9) | 0.57 | 0.29 to 0.65 (geometric mean) |

### Episodes that were wrong or did not finish

- direct t05_top5_smb_overdue #1: wrong customers
- search t05_top5_smb_overdue #0: wrong customers
- search t10_jp_two_overdue #0: wrong customers
