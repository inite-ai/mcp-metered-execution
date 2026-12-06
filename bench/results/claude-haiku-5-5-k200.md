Model claude-haiku-5-5; 144 episodes.

### All tasks

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 36/36 | 0 | 3.6 | 43,472 | 172,472 | 2,420 | 0.0053 ± 0.0042 | 10.3 ± 9.6 |
| search | 35/36 | 0 | 3.5 | 3,457 | 27,493 | 2,977 | 0.0026 ± 0.0032 | 12.4 ± 12.6 |
| program | 35/36 | 0 | 2.0 | 14,268 | 30,133 | 567 | 0.0012 ± 0.0008 | 3.4 ± 1.2 |
| hybrid | 36/36 | 0 | 2.3 | 4,295 | 10,796 | 798 | 0.0008 ± 0.0005 | 5.1 ± 2.3 |

### lookup

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 9/9 | 0 | 2.0 | 43,461 | 87,271 | 120 | 0.0026 ± 0.0025 | 2.4 ± 0.4 |
| search | 9/9 | 0 | 2.0 | 2,524 | 4,723 | 221 | 0.0003 ± 0.0000 | 2.8 ± 0.3 |
| program | 9/9 | 0 | 2.0 | 14,257 | 28,878 | 124 | 0.0009 ± 0.0008 | 1.9 ± 0.4 |
| hybrid | 9/9 | 0 | 2.0 | 3,571 | 6,397 | 200 | 0.0002 ± 0.0001 | 2.7 ± 0.4 |

### fanout

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 24/24 | 0 | 4.3 | 43,476 | 209,464 | 3,537 | 0.0065 ± 0.0044 | 14.0 ± 9.8 |
| search | 23/24 | 0 | 4.1 | 3,894 | 38,402 | 4,320 | 0.0038 ± 0.0034 | 17.0 ± 13.3 |
| program | 23/24 | 0 | 2.0 | 14,272 | 30,670 | 760 | 0.0014 ± 0.0008 | 4.0 ± 1.0 |
| hybrid | 24/24 | 0 | 2.4 | 4,652 | 12,517 | 1,063 | 0.0010 ± 0.0005 | 6.1 ± 2.1 |

### reading

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 3/3 | 0 | 3.0 | 43,471 | 132,135 | 381 | 0.0033 ± 0.0029 | 4.0 ± 0.4 |
| search | 3/3 | 0 | 3.0 | 2,757 | 8,525 | 504 | 0.0006 ± 0.0000 | 4.4 ± 0.4 |
| program | 3/3 | 0 | 2.0 | 14,267 | 29,601 | 355 | 0.0011 ± 0.0010 | 2.7 ± 0.2 |
| hybrid | 3/3 | 0 | 3.0 | 3,608 | 10,228 | 471 | 0.0005 ± 0.0001 | 4.1 ± 0.2 |

### Per task: correct of repetitions, mean cost in USD, mean model round trips

| task | direct | search | program | hybrid |
|---|---:|---:|---:|---:|
| t01_plan_and_mrr | 3/3 · $0.0026 · 2.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0009 · 2.0 | 3/3 · $0.0003 · 2.0 |
| t02_invoice_due | 3/3 · $0.0026 · 2.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0009 · 2.0 | 3/3 · $0.0002 · 2.0 |
| t03_open_tickets | 3/3 · $0.0026 · 2.0 | 3/3 · $0.0003 · 2.0 | 3/3 · $0.0009 · 2.0 | 3/3 · $0.0003 · 2.0 |
| t04_overdue_de | 3/3 · $0.0048 · 3.0 | 3/3 · $0.0019 · 3.0 | 2/3 · $0.0014 · 2.0 | 3/3 · $0.0008 · 2.0 |
| t05_top5_smb_overdue | 3/3 · $0.0103 · 5.7 | 2/3 · $0.0088 · 6.0 | 3/3 · $0.0015 · 2.0 | 3/3 · $0.0012 · 2.0 |
| t06_customers_per_country | 3/3 · $0.0051 · 4.7 | 3/3 · $0.0019 · 4.0 | 3/3 · $0.0011 · 2.0 | 3/3 · $0.0010 · 2.3 |
| t07_urgent_open_scale | 3/3 · $0.0058 · 4.0 | 3/3 · $0.0029 · 4.0 | 3/3 · $0.0015 · 2.0 | 3/3 · $0.0010 · 2.0 |
| t08_most_line_items | 3/3 · $0.0035 · 3.0 | 3/3 · $0.0009 · 3.0 | 3/3 · $0.0012 · 2.0 | 3/3 · $0.0005 · 3.0 |
| t09_days_to_pay_fr | 3/3 · $0.0039 · 3.0 | 3/3 · $0.0012 · 3.0 | 3/3 · $0.0016 · 2.0 | 3/3 · $0.0018 · 3.0 |
| t10_jp_two_overdue | 3/3 · $0.0048 · 3.0 | 3/3 · $0.0028 · 3.0 | 3/3 · $0.0013 · 2.0 | 3/3 · $0.0011 · 2.7 |
| t11_mrr_by_segment | 3/3 · $0.0140 · 7.7 | 3/3 · $0.0097 · 7.0 | 3/3 · $0.0013 · 2.0 | 3/3 · $0.0005 · 2.0 |
| t12_billing_complaint | 3/3 · $0.0033 · 3.0 | 3/3 · $0.0006 · 3.0 | 3/3 · $0.0011 · 2.0 | 3/3 · $0.0005 · 3.0 |

### What the model did

| arm | direct tool calls | programs run | programs that failed | calls made inside programs | tool searches | tool result characters into context |
|---|---:|---:|---:|---:|---:|---:|
| direct | 25.8 | 0.0 | 0.0 | 0.0 | 0.0 | 8723.2 |
| search | 25.9 | 0.0 | 0.0 | 0.0 | 1.3 | 8745.9 |
| program | 0.2 | 0.8 | 0.0 | 25.7 | 0.0 | 1206.2 |
| hybrid | 0.8 | 0.8 | 0.0 | 26.8 | 1.3 | 1650.5 |

### Each arm against tool search, case by case

12 cases (a question in one wording). Success difference in percentage points; cost as a ratio of means per case. Intervals are 95% by bootstrap over cases.

| arm | cases better | cases worse | success difference, pp | cost, × search (median case) | cost ratio, 95% |
|---|---:|---:|---:|---:|---:|
| direct | 1 | 0 | 2.8 (0.0 to 8.3) | 3.33 | 2.28 to 5.04 (geometric mean) |
| program | 1 | 1 | 0.0 (-8.3 to 8.3) | 1.36 | 0.49 to 1.61 (geometric mean) |
| hybrid | 1 | 0 | 2.8 (0.0 to 8.3) | 0.57 | 0.27 to 0.71 (geometric mean) |

### Episodes that were wrong or did not finish

- program t04_overdue_de #2: wrong invoices
- search t05_top5_smb_overdue #0: wrong customers
