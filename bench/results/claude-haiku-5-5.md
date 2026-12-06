Model claude-haiku-5-5; 432 episodes.

### All tasks

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 102/108 | 0 | 3.4 | 10,008 | 49,567 | 2,646 | 0.0029 ± 0.0031 | 10.4 ± 10.7 |
| search | 108/108 | 0 | 3.4 | 3,483 | 25,620 | 2,822 | 0.0026 ± 0.0030 | 11.8 ± 11.5 |
| program | 107/108 | 0 | 2.0 | 4,040 | 10,059 | 646 | 0.0007 ± 0.0004 | 3.7 ± 1.6 |
| hybrid | 107/108 | 0 | 2.4 | 4,337 | 10,987 | 779 | 0.0008 ± 0.0004 | 5.0 ± 2.1 |

### lookup

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 27/27 | 0 | 2.0 | 9,998 | 20,355 | 131 | 0.0007 ± 0.0006 | 2.0 ± 0.4 |
| search | 27/27 | 0 | 2.0 | 2,635 | 4,964 | 244 | 0.0003 ± 0.0001 | 3.0 ± 0.5 |
| program | 27/27 | 0 | 2.0 | 4,030 | 8,660 | 211 | 0.0004 ± 0.0002 | 2.2 ± 0.4 |
| hybrid | 27/27 | 0 | 2.0 | 3,729 | 6,745 | 236 | 0.0004 ± 0.0002 | 2.7 ± 0.5 |

### fanout

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 66/72 | 0 | 4.0 | 10,012 | 62,755 | 3,874 | 0.0040 ± 0.0032 | 14.4 ± 11.1 |
| search | 72/72 | 0 | 4.0 | 3,888 | 35,493 | 4,077 | 0.0037 ± 0.0031 | 16.0 ± 12.1 |
| program | 71/72 | 0 | 2.1 | 4,044 | 10,705 | 847 | 0.0008 ± 0.0003 | 4.4 ± 1.4 |
| hybrid | 71/72 | 0 | 2.4 | 4,629 | 12,585 | 1,019 | 0.0010 ± 0.0004 | 6.1 ± 1.8 |

### reading

| arm | correct | unfinished | model round trips | first prompt, tokens | tokens processed | output tokens | cost, USD (mean ± sd) | model time, s (mean ± sd) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| direct | 9/9 | 0 | 3.0 | 10,003 | 31,691 | 370 | 0.0009 ± 0.0006 | 3.2 ± 0.3 |
| search | 9/9 | 0 | 3.0 | 2,785 | 8,606 | 513 | 0.0005 ± 0.0002 | 4.1 ± 0.5 |
| program | 9/9 | 0 | 2.0 | 4,035 | 9,090 | 339 | 0.0005 ± 0.0002 | 2.5 ± 0.3 |
| hybrid | 9/9 | 0 | 3.0 | 3,828 | 10,928 | 497 | 0.0007 ± 0.0001 | 4.0 ± 0.4 |

### Per task: correct of repetitions, mean cost in USD, mean model round trips

| task | direct | search | program | hybrid |
|---|---:|---:|---:|---:|
| t01_plan_and_mrr | 9/9 · $0.0006 · 2.0 | 9/9 · $0.0003 · 2.0 | 9/9 · $0.0004 · 2.0 | 9/9 · $0.0004 · 2.0 |
| t02_invoice_due | 9/9 · $0.0007 · 2.0 | 9/9 · $0.0003 · 2.0 | 9/9 · $0.0004 · 2.0 | 9/9 · $0.0003 · 2.0 |
| t03_open_tickets | 9/9 · $0.0007 · 2.0 | 9/9 · $0.0004 · 2.0 | 9/9 · $0.0004 · 2.0 | 9/9 · $0.0004 · 2.0 |
| t04_overdue_de | 7/9 · $0.0026 · 3.0 | 9/9 · $0.0023 · 3.0 | 8/9 · $0.0010 · 2.0 | 8/9 · $0.0011 · 2.1 |
| t05_top5_smb_overdue | 5/9 · $0.0080 · 6.3 | 9/9 · $0.0078 · 5.7 | 9/9 · $0.0011 · 2.1 | 9/9 · $0.0012 · 2.7 |
| t06_customers_per_country | 9/9 · $0.0020 · 3.0 | 9/9 · $0.0019 · 3.9 | 9/9 · $0.0005 · 2.0 | 9/9 · $0.0007 · 2.0 |
| t07_urgent_open_scale | 9/9 · $0.0033 · 4.0 | 9/9 · $0.0029 · 4.0 | 9/9 · $0.0009 · 2.0 | 9/9 · $0.0012 · 2.2 |
| t08_most_line_items | 9/9 · $0.0013 · 3.0 | 9/9 · $0.0010 · 3.0 | 9/9 · $0.0006 · 2.0 | 9/9 · $0.0006 · 3.0 |
| t09_days_to_pay_fr | 9/9 · $0.0015 · 3.0 | 9/9 · $0.0015 · 3.0 | 9/9 · $0.0011 · 2.1 | 9/9 · $0.0014 · 2.3 |
| t10_jp_two_overdue | 9/9 · $0.0027 · 3.0 | 9/9 · $0.0025 · 3.0 | 9/9 · $0.0008 · 2.0 | 9/9 · $0.0014 · 2.8 |
| t11_mrr_by_segment | 9/9 · $0.0102 · 6.6 | 9/9 · $0.0095 · 6.3 | 9/9 · $0.0008 · 2.3 | 9/9 · $0.0009 · 2.2 |
| t12_billing_complaint | 9/9 · $0.0009 · 3.0 | 9/9 · $0.0005 · 3.0 | 9/9 · $0.0005 · 2.0 | 9/9 · $0.0007 · 3.0 |

### What the model did

| arm | direct tool calls | programs run | programs that failed | calls made inside programs | tool searches | tool result characters into context |
|---|---:|---:|---:|---:|---:|---:|
| direct | 25.8 | 0.0 | 0.0 | 0.0 | 0.0 | 8772.7 |
| search | 26.2 | 0.0 | 0.0 | 0.0 | 1.3 | 8781.9 |
| program | 0.0 | 1.0 | 0.0 | 29.3 | 0.0 | 1328.3 |
| hybrid | 0.8 | 0.8 | 0.0 | 30.2 | 1.3 | 1375.6 |

### Correct by wording of the question

The same twelve questions in each wording. The last column is the worst wording: the figure to quote.

| arm | wording 0 | wording 1 | wording 2 | worst |
|---|---:|---:|---:|---:|
| direct | 35/36 | 35/36 | 32/36 | 32/36 |
| search | 36/36 | 36/36 | 36/36 | 36/36 |
| program | 36/36 | 36/36 | 35/36 | 35/36 |
| hybrid | 36/36 | 35/36 | 36/36 | 35/36 |

### Each arm against tool search, case by case

36 cases (a question in one wording). Success difference in percentage points; cost as a ratio of means per case. Intervals are 95% by bootstrap over cases.

| arm | cases better | cases worse | success difference, pp | cost, × search (median case) | cost ratio, 95% |
|---|---:|---:|---:|---:|---:|
| direct | 0 | 4 | -5.6 (-11.1 to -0.9) | 1.17 | 1.21 to 1.47 (geometric mean) |
| program | 0 | 1 | -0.9 (-2.8 to 0.0) | 0.55 | 0.34 to 0.59 (geometric mean) |
| hybrid | 0 | 1 | -0.9 (-2.8 to 0.0) | 0.59 | 0.40 to 0.67 (geometric mean) |

### Episodes that were wrong or did not finish

- direct t04_overdue_de #0: wrong invoices
- direct t04_overdue_de #2: wrong invoices
- direct t05_top5_smb_overdue #2: wrong customers
- direct t05_top5_smb_overdue #0: wrong customers
- direct t05_top5_smb_overdue #1: wrong customers
- direct t05_top5_smb_overdue #2: wrong customers
- hybrid t04_overdue_de #1: wrong invoices
- program t04_overdue_de #2: wrong invoices
