For github.com/modelcontextprotocol/financial-services-interest-group/issues/22,
to post under the author's own account. Check that billing pull request 337 is
merged before posting, or change "is now on main" for the last item.

---

@frostyhand, two things done since your reply, and one your pay-twice numbers
made me change.

- **One binding.** The gateway now states `terms` with `termsHash` in both
  refusal forms (ours, and inside x402's `PaymentRequired` as an extension),
  takes an optional `termsHash` in the authorization, and refuses a payment
  made under terms that are no longer in force. The receipt names `termsId`
  and `termsHash` on both rails, credits and x402, so the two can be checked
  the same way. The four vectors are a test in the repository. It is stateless
  and has no expiry yet: `termsId` is derived from the other members, and
  `validUntil` is not issued. On main in inite-ai/inite-billing-service
  (pull request 334), behind switches that are off by default.
- **Retry after a lost response.** Your finding 2 (agents pay again knowingly,
  to get what they paid for) described our gateway. We refused a repeat of a
  charged key with "used, the answer is not kept": no double charge under the
  key, and the caller paid and empty-handed. Now the gateway can keep the
  answer for the key's lifetime and return it for the same call, the same
  caller and, with x402, the same payment, marked `replayed`. The tool does
  not run again. That is the seller's half of "resend the same signature".
  (pull request 337.)
- **Who holds the proof while the tool runs.** For the call: with x402 our
  gateway holds the signed payment from verification to settlement and strips
  it from the request before the tool's operator sees it. If it helps, I can
  write that up as the server-settles case for the open question.

A demo fits in two minutes: refusal with terms, wallet signs, paid call with
receipt, lost answer returned, terms changed. It runs the real gateway and
wallet code against a local chain stand-in; nothing I show on the 17th will
be a live Base transaction unless I say so on the call.

Drafted with AI assistance (Claude); the code and the runs are ours.
