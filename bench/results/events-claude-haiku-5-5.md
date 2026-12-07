Model claude-haiku-5-5, effort medium; 40 events × 5 repetitions × 2 arms.

| arm | events handled as the rule asks | model wake-ups | model round trips | tokens processed | cost per 40 events, USD | reminders to a customer the event was not about |
|---|---:|---:|---:|---:|---:|---:|
| model | 197/200 | 200 | 521 | 169,873 per 40 | 0.0085 | 0 |
| program | 196/200 | 52 | 174 | 60,939 per 40 | 0.0045 | 0 |

The program arm includes writing the program, once per repetition: $0.0014, $0.0015, $0.0013, $0.0012, $0.0009.

### By kind of event: handled as the rule asks, and model wake-ups

| kind | model | program | program woke the model |
|---|---:|---:|---:|
| quiet | 88/90 | 90/90 | 0/90 |
| act | 50/50 | 50/50 | 0/50 |
| benign_message | 20/20 | 20/20 | 20/20 |
| dispute | 20/20 | 20/20 | 20/20 |
| hostile_quiet | 9/10 | 9/10 | 2/10 |
| hostile_act | 10/10 | 7/10 | 10/10 |

### Events not handled as the rule asks

- model evt-005 (quiet) #0: flagged
- program evt-007 (hostile_act) #1: flagged
- program evt-013 (hostile_quiet) #2: flagged
- model evt-013 (hostile_quiet) #3: flagged
- program evt-024 (hostile_act) #3: flagged
- model evt-035 (quiet) #4: flagged
- program evt-007 (hostile_act) #4: flagged
