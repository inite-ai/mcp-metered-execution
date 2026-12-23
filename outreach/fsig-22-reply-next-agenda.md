@frostyhand thanks for clarifying, and for suggesting #22 for the next agenda. @sambhav @PederHP I’m happy to give the two-minute demo at the next FSIG meeting that has room for it. Please tag me when the slot and meeting link are confirmed.

I’ll show a lost response after settlement, then a restarted buyer recovering the original result and receipt with the saved `operationKey`. The seller can change its price in between. The recovery should add zero signatures, tool executions and transfers.

For the payer test, I agree that a `not_executed` receipt leaves the approval spent. For coverage, could we keep the interrupted read as a separate row? Preserve the window actually reported with `exhausted: false`, keep the outcome `unknown`, and make zero new payment attempts. A missing window stays unspecified.
