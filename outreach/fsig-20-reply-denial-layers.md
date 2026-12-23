@VoiceScapee @ojusave I can fill in the missing INITE row from my [previous comparison](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/20#issuecomment-7851507261). With the existing-claim recheck omitted at commit, **100/100 forced two-worker races produced two transfers**. Both keys were on disk before signing. With the atomic claim, 100/100 two-worker and 100/100 eight-worker races produced one transfer each. One approval covered a 0.02 USDC lookup and the shared 0.05 cap left room for two. Settlement was simulated.

I also ran the two disclosure checks locally against [Billing a54a317](https://github.com/inite-ai/inite-billing-service/tree/a54a317531ebf36b63ba16df485c7e1ea1140ba3).

| Enforcement point | Pending | After settlement |
| --- | --- | --- |
| Host, B can spend but cannot continue A’s task | Claim and read denied, 0 seller lookups | Same |
| Seller, a different buyer account supplies the same key | 1 lookup, `unknown` | 1 lookup, `unknown` |

Neither path disclosed an answer or receipt. Once the host explicitly authorized B to continue under the original buyer account, one lookup returned the verified answer and receipt with no additional signature or paid send.

I’d report the enforcement point, lookup count and disclosure outcome separately in January. The second row tests buyer scoping. It says nothing about the seller distinguishing agents within a shared account. The fixture supplied identities locally.
