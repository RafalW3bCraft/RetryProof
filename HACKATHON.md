# RetryProof · Stellar Hacks Full Orbit

[Watch with narration and English captions](https://rafalw3bcraft.github.io/RetryProof/watch.html) · [Try the interactive replay](https://rafalw3bcraft.github.io/RetryProof/)

## Short description

When a payout worker stops mid-batch, its replacement has to decide whether sending again will pay someone twice. RetryProof lets a replacement worker recover a Stellar payout batch from its original CSV and publicly readable Soroban receipts.

## What to show in 60 seconds

| Time | Action | What the viewer can check |
|---|---|---|
| 0–10 s | Open the recorded Testnet run at the interruption. | The operator owes 60 XLM. The observer saw 30 XLM settle, but #42 has an unknown worker status. |
| 10–25 s | Select Resume with worker B. | Two jobs switch to recovered. Only #43 receives a new transfer. |
| 25–40 s | Select Retry payment #42 and compare both transaction links. | The hash changes and a fee is charged. The recipient gets zero additional XLM. |
| 40–50 s | Select Test changed terms. | A 25 XLM request and a different recipient both fail simulation. |
| 50–60 s | Open the evidence JSON and show the live verification command. | Both the original and replay return the receipt from ledger 6280435. |

The recorded walkthrough uses actual Testnet data. To reproduce independently, start the local app and choose Live run. The staged interruption is an intentional process exit between rows. No customer accounts, funds or external approvals are involved.

## Verify the result

After `npm ci`, run `npm run verify:offline` to check the saved demonstration without RPC. Then run `npm run verify` for current network confirmation. If the original history has expired, launch `npm run demo`, select **Live run**, finish all five stages and choose **Verify this run**. The dashboard labels each source of evidence separately.

## Technical contribution

The job ID remains fixed when a worker reconstructs the transaction. A payer authorizes the full payment, then a Soroban contract transfers native XLM and commits an immutable receipt atomically. An identical call returns the receipt. A changed call fails. The CLI and the browser demonstration both use the same code path.

## Evidence for the entry

- [Testnet contract](https://stellar.expert/explorer/testnet/contract/CDVJZ7FOSKQ6MXVZRVDOOPN2HGC7ZLLEE53GWCOUJBUQKCMFYBEMWB3Q)
- [Original 20 XLM transfer](https://horizon-testnet.stellar.org/transactions/3b0fe514592c350ffed9431a39af3376efe70c64c67a0bb0aac4d250cef1ffc3)
- [Fresh invocation returning the receipt](https://horizon-testnet.stellar.org/transactions/937c12ce21fffa89767e4477b3f4f29ecd4d7206a6b701a5d7ca6712eb790dae)
- Two Testnet runs, each with three transfers, 60 XLM in recipient credits and zero duplicate credits. The tested deployments, raw data, limitations and instructions are in the README and evidence directory.
