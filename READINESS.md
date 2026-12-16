# Release review · 16 December 2026

## Submission scope

RetryProof is a Stellar Testnet demonstration for developers managing repeated contributor payouts. It supports one fixed XLM asset per deployed instance and one transfer per job. The runner is intentionally limited to Testnet. It is unsuitable for production funds.

| Check | Evidence and limits |
|---|---|
| Public source and reproducibility | [Repository](https://github.com/RafalW3bCraft/RetryProof), MIT license, npm and Cargo lockfiles, [run command](README.md#how-to-run), CI recipe and compiled WASM |
| Stellar usage | [Deployment](evidence/deployment.json), [CLI run](evidence/run.json), [browser run](evidence/browser-run.json), [captured RPC results](evidence/rpc.json) |
| Working product | In each recorded run, 60 Testnet XLM reached three accounts. A fourth invocation returned the original receipt with no second transfer. Account setup and fees are reported separately. |
| Innovation | A stable business ID survives a freshly signed envelope and a worker restart without a shared history database. The same receipt binds the original recipient and amount. |
| Market fit | SDK and payment application issue reports linked from the README document the problem. Customer adoption and willingness to pay remain untested. |
| Code quality | Eight Soroban tests and twenty-two Node tests. Browser smoke tests cover playback and an optional live run. The dependency audit for this revision found no known npm advisories. This is not a security audit. |
| Honest demonstration | Worker A exits deliberately. The observer retains the response and worker B gets no checkpoint. Conflict tests are RPC simulations. Public playback reads a captured run. Only the local runner initiates Testnet transactions. |

## Changes after the first runs

- The verifier now rejects partial RPC history as incomplete and checks recovered rows, ledger order, signed envelopes and original receipts.
- A client that observes an empty slot can lose a race before settlement. The client now classifies an identical successful no-transfer invocation as a replay. Inconsistent token and receipt event counts stop the run.
- The CLI checks for malformed IDs before encoding and requires a pinned payer before sending. The attempt journal is flushed before broadcasting. The dashboard only accepts same-origin commands with the current session identifier.

## Follow-up verification

- The signed payment arguments and the exact transfer and receipt event payloads are checked against the job. An unrelated payment with the same event names cannot pass. The replay must have zero contract events.
- The saved-evidence check validates the seven envelopes and cross-checks the event list against transaction metadata without calling an RPC. Live confirmation stays separate. A final button verifies the current session instead of silently falling back to the demo.
- The narrated walkthrough includes subtitles and an HTML transcript. The interactive demo remains read-only on GitHub Pages. Complete a live session locally for independent confirmation.
- The negative tests cover substituted envelopes, changed fees, missing captures, reordered ledger evidence, mismatched payment events, altered checkpoint balances and incorrect simulation outcomes. No contract change or redeployment was needed.

## Production blockers

| Priority | Required work before real funds | Acceptance test |
|---|---|---|
| Critical | Commission an independent contract and signing-flow review. Pin a reviewed deployment and approved native asset in a separate mainnet configuration. | Resolve critical findings, reproduce the audited WASM and verify full authorization arguments and deployment provenance. |
| Critical | Replace in-process secrets with a protected signing service, explicit operator permissions and policy limits. | A compromised web session cannot sign or redirect an unapproved payout. Test rotation and revocation. |
| Critical | Give every business payment a durable canonical ID. Store the approved manifest and recovery journal independently of the worker. | Kill workers at each submission boundary, recover from a replicated backup and demonstrate no duplicate credit under concurrent transaction sources. |
| High | Implement sequence coordination, RPC failover, reconciliation and retention beyond the RPC window. | Exercise real concurrent channels, delayed responses, rate limits and independent state reconciliation. An unknown outcome must remain unresolved. |
| High | Operate TTL extension, archival recovery and network-reset detection. Budget fees and storage per payout. | Restore archived entries on a controlled network, verify the same receipt and alert before operational thresholds are reached. |
| High | Design a multi-user service separately from the local demo. Add observability, privacy review, incident response and integration-specific compliance review. | Test tenant isolation, restricted logs, incident drills and recovery objectives before enabling real users. |

Direct transfers, new IDs, another payer, another contract or a reset network fall outside this guarantee. A wrong first payment cannot be reversed by this contract. Read [Stellar state archival](https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival) and [transaction history limits](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getTransaction) when planning operations.
