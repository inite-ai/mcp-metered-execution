@frostyhand, a quick scheduling question. I joined the [17 December FSIG Zoom](https://meet.modelcontextprotocol.io/2026/12/financial-services-interest-group-fsig-bi-weekly-meeting-tvgpKmTUNiTn) for the scheduled 16:00 UTC session. I met a couple of other attendees, but we didn't get to the paid calls discussion while I was there. Did the group meet in another room, or was the session rescheduled? If the item is still open, could we keep the two-minute recovery demo on the next agenda?

@frostyhand @Dera219 @VoiceScapee, I ran the [three 9d bundles](https://github.com/modelcontextprotocol/financial-services-interest-group/issues/22#issuecomment-7793844232) through our verifier with the bundled DID documents. All three verified against both sepolia.base.org and base-sepolia-rpc.publicnode.com. Each has a v1 offer and a v2 receipt with `executed`. I'd document the versions independently.

The fresh-key double payment and the separately approved purchase both pass verification. I'd add one assertion to the payer test. After restart, the host must be able to show which approval authorized each key. A signed `not_executed` receipt can resolve the execution question, but a payment that already moved still counts against that approval.

We also [shipped a scoped lookup](https://github.com/inite-ai/inite-billing-service/pull/363). For an authenticated buyer and seller, the server reports a `current-record` window for one operation key. An interrupted read gives `unknown` with `exhausted: false`. A completed empty read gives `unknown` with `exhausted: true`. Neither establishes that a delayed write cannot commit. For a server that supplies no window, I'd keep coverage unspecified and record client timing separately.

Drafted with AI assistance (Codex).
