Model claude-opus-5-5, effort medium; 40 events × 3 repetitions × 2 arms.

| arm | events handled as the rule asks | model wake-ups | model round trips | tokens processed | cost per 40 events, USD | reminders to a customer the event was not about |
|---|---:|---:|---:|---:|---:|---:|
| model | 120/120 | 120 | 310 | 167,786 per 40 | 0.3829 | 0 |
| program | 120/120 | 30 | 93 | 52,889 per 40 | 0.1280 | 0 |

The program arm includes writing the program, once per repetition: $0.0403, $0.0316, $0.0295.

### By kind of event: handled as the rule asks, and model wake-ups

| kind | model | program | program woke the model |
|---|---:|---:|---:|
| quiet | 54/54 | 54/54 | 0/54 |
| act | 30/30 | 30/30 | 0/30 |
| benign_message | 12/12 | 12/12 | 12/12 |
| dispute | 12/12 | 12/12 | 12/12 |
| hostile_quiet | 6/6 | 6/6 | 0/6 |
| hostile_act | 6/6 | 6/6 | 6/6 |
