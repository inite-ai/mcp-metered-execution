Model claude-haiku-5-5; 144 episodes.

### All tasks

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 36/36 | 0 | 3.3 | 10,003 | 49,635 | 2,653 | 0.0060 ± 0.0057 | 10.2 ± 10.7 |
| search | 35/36 | 0 | 3.5 | 3,321 | 26,906 | 2,924 | 0.0039 ± 0.0047 | 12.3 ± 12.6 |
| program | 34/36 | 0 | 2.0 | 4,035 | 9,749 | 621 | 0.0012 ± 0.0003 | 3.5 ± 1.5 |
| hybrid | 36/36 | 0 | 2.4 | 4,287 | 11,107 | 754 | 0.0014 ± 0.0006 | 4.9 ± 2.0 |

### lookup

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 9/9 | 0 | 2.0 | 9,992 | 20,332 | 120 | 0.0021 ± 0.0000 | 1.8 ± 0.1 |
| search | 9/9 | 0 | 2.0 | 2,684 | 5,045 | 227 | 0.0006 ± 0.0001 | 2.7 ± 0.2 |
| program | 9/9 | 0 | 2.0 | 4,024 | 8,645 | 210 | 0.0009 ± 0.0000 | 2.0 ± 0.2 |
| hybrid | 9/9 | 0 | 2.0 | 3,523 | 6,297 | 196 | 0.0007 ± 0.0001 | 2.4 ± 0.2 |

### fanout

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 24/24 | 0 | 3.9 | 10,007 | 62,859 | 3,885 | 0.0078 ± 0.0062 | 14.1 ± 11.2 |
| search | 23/24 | 0 | 4.1 | 3,578 | 37,241 | 4,234 | 0.0054 ± 0.0051 | 16.8 ± 13.3 |
| program | 22/24 | 0 | 2.0 | 4,039 | 10,247 | 812 | 0.0013 ± 0.0002 | 4.2 ± 1.4 |
| hybrid | 24/24 | 0 | 2.5 | 4,645 | 12,972 | 994 | 0.0017 ± 0.0005 | 5.9 ± 1.6 |

### reading

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 3/3 | 0 | 3.0 | 10,002 | 31,748 | 401 | 0.0033 ± 0.0000 | 3.4 ± 0.1 |
| search | 3/3 | 0 | 3.0 | 3,175 | 9,815 | 541 | 0.0012 ± 0.0001 | 4.7 ± 0.6 |
| program | 3/3 | 0 | 2.0 | 4,034 | 9,080 | 325 | 0.0010 ± 0.0000 | 2.3 ± 0.1 |
| hybrid | 3/3 | 0 | 3.0 | 3,710 | 10,611 | 508 | 0.0013 ± 0.0000 | 4.1 ± 0.2 |

### Per task: correct of repetitions, mean cost in USD, mean model round trips

| task | direct | search | program | hybrid |
|---|---:|---:|---:|---:|
| t01_plan_and_mrr | 3/3 · $0.0021 · 2.0 | 3/3 · $0.0006 · 2.0 | 3/3 · $0.0009 · 2.0 | 3/3 · $0.0008 · 2.0 |
| t02_invoice_due | 3/3 · $0.0021 · 2.0 | 3/3 · $0.0006 · 2.0 | 3/3 · $0.0010 · 2.0 | 3/3 · $0.0006 · 2.0 |
| t03_open_tickets | 3/3 · $0.0021 · 2.0 | 3/3 · $0.0006 · 2.0 | 3/3 · $0.0010 · 2.0 | 3/3 · $0.0007 · 2.0 |
| t04_overdue_de | 3/3 · $0.0050 · 3.0 | 3/3 · $0.0032 · 3.0 | 2/3 · $0.0015 · 2.0 | 3/3 · $0.0016 · 2.0 |
| t05_top5_smb_overdue | 3/3 · $0.0135 · 5.0 | 2/3 · $0.0134 · 6.7 | 3/3 · $0.0015 · 2.0 | 3/3 · $0.0020 · 3.0 |
| t06_customers_per_country | 3/3 · $0.0044 · 3.0 | 3/3 · $0.0029 · 4.0 | 3/3 · $0.0011 · 2.0 | 3/3 · $0.0011 · 2.0 |
| t07_urgent_open_scale | 3/3 · $0.0065 · 4.0 | 3/3 · $0.0039 · 4.0 | 3/3 · $0.0014 · 2.0 | 3/3 · $0.0019 · 2.7 |
| t08_most_line_items | 3/3 · $0.0036 · 3.0 | 3/3 · $0.0016 · 3.0 | 3/3 · $0.0011 · 2.0 | 3/3 · $0.0017 · 3.0 |
| t09_days_to_pay_fr | 3/3 · $0.0039 · 3.0 | 3/3 · $0.0018 · 3.0 | 2/3 · $0.0017 · 2.0 | 3/3 · $0.0019 · 2.7 |
| t10_jp_two_overdue | 3/3 · $0.0050 · 3.0 | 3/3 · $0.0033 · 3.0 | 3/3 · $0.0014 · 2.0 | 3/3 · $0.0020 · 2.7 |
| t11_mrr_by_segment | 3/3 · $0.0209 · 7.0 | 3/3 · $0.0133 · 6.3 | 3/3 · $0.0012 · 2.0 | 3/3 · $0.0011 · 2.3 |
| t12_billing_complaint | 3/3 · $0.0033 · 3.0 | 3/3 · $0.0012 · 3.0 | 3/3 · $0.0010 · 2.0 | 3/3 · $0.0013 · 3.0 |

### What the model did

| arm | direct tool calls | programs run | programs that failed | calls made inside programs | tool searches | tool result characters into context |
|---|---:|---:|---:|---:|---:|---:|
| direct | 25.8 | 0.0 | 0.0 | 0.0 | 0.0 | 8723.2 |
| search | 26.1 | 0.0 | 0.0 | 0.0 | 1.3 | 9459.3 |
| program | 0.0 | 1.0 | 0.0 | 27.8 | 0.0 | 1322.7 |
| hybrid | 1.1 | 0.8 | 0.0 | 28.4 | 1.4 | 1448.1 |

### Each arm against tool search, case by case

12 cases (a question in one wording). Success difference in percentage points; cost as a ratio of means per case. Intervals are 95% by bootstrap over cases.

| arm | cases better | cases worse | success difference, pp | cost, × search (median case) | cost ratio, 95% |
|---|---:|---:|---:|---:|---:|
| direct | 1 | 0 | 2.8 (0.0 to 8.3) | 2.20 | 1.65 to 2.57 (geometric mean) |
| program | 1 | 2 | -2.8 (-11.1 to 5.6) | 0.65 | 0.31 to 0.91 (geometric mean) |
| hybrid | 1 | 0 | 2.8 (0.0 to 8.3) | 1.05 | 0.35 to 0.88 (geometric mean) |

### Episodes that were wrong or did not finish

- program t04_overdue_de #1: wrong invoices
- program t09_days_to_pay_fr #0: wrong invoices
- search t05_top5_smb_overdue #1: wrong customers
