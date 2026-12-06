Model claude-haiku-5-5; 144 episodes.

### All tasks

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 35/36 | 0 | 3.4 | 10,003 | 49,279 | 2,526 | 0.0028 ± 0.0029 | 9.8 ± 10.0 |
| search | 33/36 | 0 | 3.4 | 3,386 | 24,745 | 2,606 | 0.0024 ± 0.0027 | 10.8 ± 9.3 |
| program | 34/36 | 0 | 2.1 | 4,035 | 10,119 | 633 | 0.0007 ± 0.0004 | 3.6 ± 1.5 |
| hybrid | 36/36 | 0 | 2.5 | 4,483 | 12,421 | 762 | 0.0008 ± 0.0005 | 5.0 ± 1.9 |

### lookup

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 9/9 | 0 | 2.0 | 9,992 | 20,332 | 120 | 0.0007 ± 0.0006 | 1.9 ± 0.4 |
| search | 9/9 | 0 | 2.0 | 2,572 | 4,820 | 225 | 0.0003 ± 0.0000 | 2.8 ± 0.2 |
| program | 9/9 | 0 | 2.0 | 4,024 | 8,608 | 208 | 0.0004 ± 0.0002 | 2.1 ± 0.2 |
| hybrid | 9/9 | 0 | 2.0 | 3,526 | 6,308 | 202 | 0.0002 ± 0.0001 | 2.6 ± 0.3 |

### fanout

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 23/24 | 0 | 4.0 | 10,007 | 62,321 | 3,692 | 0.0039 ± 0.0031 | 13.6 ± 10.3 |
| search | 21/24 | 0 | 4.0 | 3,770 | 34,246 | 3,760 | 0.0034 ± 0.0029 | 14.7 ± 9.2 |
| program | 22/24 | 0 | 2.1 | 4,039 | 10,814 | 830 | 0.0008 ± 0.0003 | 4.3 ± 1.3 |
| hybrid | 24/24 | 0 | 2.7 | 4,874 | 14,747 | 1,005 | 0.0010 ± 0.0004 | 6.1 ± 1.4 |

### reading

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 3/3 | 0 | 3.0 | 10,002 | 31,780 | 422 | 0.0010 ± 0.0007 | 3.5 ± 0.1 |
| search | 3/3 | 0 | 3.0 | 2,753 | 8,519 | 511 | 0.0005 ± 0.0002 | 4.3 ± 0.3 |
| program | 3/3 | 0 | 2.0 | 4,034 | 9,090 | 333 | 0.0005 ± 0.0003 | 2.4 ± 0.4 |
| hybrid | 3/3 | 0 | 3.0 | 4,233 | 12,155 | 499 | 0.0007 ± 0.0001 | 4.1 ± 0.7 |

### Per task: correct of repetitions, mean cost in USD, mean model round trips

| task | direct | search | program | hybrid |
|---|---:|---:|---:|---:|
| t01_plan_and_mrr | 3/3 · $0.0006 · 2.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0003 · 2.0 |
| t02_invoice_due | 3/3 · $0.0007 · 2.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0004 · 2.0 | 3/3 · $0.0002 · 2.0 |
| t03_open_tickets | 3/3 · $0.0007 · 2.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0004 · 2.0 | 3/3 · $0.0003 · 2.0 |
| t04_overdue_de | 3/3 · $0.0026 · 3.0 | 1/3 · $0.0021 · 3.0 | 2/3 · $0.0009 · 2.0 | 3/3 · $0.0009 · 2.3 |
| t05_top5_smb_overdue | 2/3 · $0.0074 · 6.7 | 2/3 · $0.0065 · 5.0 | 3/3 · $0.0009 · 2.0 | 3/3 · $0.0012 · 2.0 |
| t06_customers_per_country | 3/3 · $0.0021 · 3.0 | 3/3 · $0.0019 · 4.0 | 3/3 · $0.0005 · 2.0 | 3/3 · $0.0007 · 2.7 |
| t07_urgent_open_scale | 3/3 · $0.0032 · 4.0 | 3/3 · $0.0028 · 4.0 | 3/3 · $0.0009 · 2.0 | 3/3 · $0.0015 · 3.3 |
| t08_most_line_items | 3/3 · $0.0012 · 3.0 | 3/3 · $0.0007 · 3.0 | 3/3 · $0.0006 · 2.0 | 3/3 · $0.0007 · 3.0 |
| t09_days_to_pay_fr | 3/3 · $0.0016 · 3.0 | 3/3 · $0.0012 · 3.0 | 2/3 · $0.0012 · 2.0 | 3/3 · $0.0011 · 2.7 |
| t10_jp_two_overdue | 3/3 · $0.0027 · 3.0 | 3/3 · $0.0027 · 3.0 | 3/3 · $0.0010 · 2.3 | 3/3 · $0.0013 · 3.0 |
| t11_mrr_by_segment | 3/3 · $0.0101 · 6.7 | 3/3 · $0.0093 · 6.7 | 3/3 · $0.0008 · 2.3 | 3/3 · $0.0008 · 2.3 |
| t12_billing_complaint | 3/3 · $0.0010 · 3.0 | 3/3 · $0.0005 · 3.0 | 3/3 · $0.0005 · 2.0 | 3/3 · $0.0007 · 3.0 |

### What the model did

| arm | direct tool calls | programs run | programs that failed | calls made inside programs | tool searches | tool result characters into context |
|---|---:|---:|---:|---:|---:|---:|
| direct | 25.8 | 0.0 | 0.0 | 0.0 | 0.0 | 8733.4 |
| search | 25.8 | 0.0 | 0.0 | 0.0 | 1.3 | 8723.2 |
| program | 0.0 | 1.1 | 0.0 | 26.6 | 0.0 | 1438.1 |
| hybrid | 1.0 | 0.8 | 0.0 | 27.1 | 1.4 | 1745.5 |

### Each arm against tool search, case by case

12 cases (a question in one wording). Success difference in percentage points; cost as a ratio of means per case. Intervals are 95% by bootstrap over cases.

| arm | cases better | cases worse | success difference, pp | cost, × search (median case) | cost ratio, 95% |
|---|---:|---:|---:|---:|---:|
| direct | 1 | 0 | 5.6 (0.0 to 16.7) | 1.40 | 1.25 to 1.73 (geometric mean) |
| program | 2 | 1 | 2.8 (-5.6 to 11.1) | 0.84 | 0.29 to 0.82 (geometric mean) |
| hybrid | 2 | 0 | 8.3 (0.0 to 22.2) | 0.54 | 0.33 to 0.76 (geometric mean) |

### With tools that take 200 ms a call

| arm | model time, s | waiting for tools, s | together, s |
|---|---:|---:|---:|
| direct | 9.8 | 0.5 | 10.3 |
| search | 10.8 | 0.5 | 11.3 |
| program | 3.6 | 1.4 | 5.0 |
| hybrid | 5.0 | 2.3 | 7.3 |

### Episodes that were wrong or did not finish

- direct t05_top5_smb_overdue #0: wrong customers
- program t04_overdue_de #2: wrong invoices
- program t09_days_to_pay_fr #2: wrong invoices
- search t04_overdue_de #0: wrong invoices
- search t04_overdue_de #1: wrong invoices
- search t05_top5_smb_overdue #0: wrong customers
