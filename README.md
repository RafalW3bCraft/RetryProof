# RetryProof

**Resume an interrupted Stellar payout batch from another worker.** A contributor should receive their bounty once, even when a new worker rebuilds a transaction from the original CSV. RetryProof records a payer-scoped receipt in the same Soroban invocation that transfers Testnet XLM.

Built for Stellar Hacks Full Orbit, December 2026. Testnet only. This prototype has no production audit.

[Watch the narrated demo](https://rafalw3bcraft.github.io/RetryProof/watch.html) · [Try the replay](https://rafalw3bcraft.github.io/RetryProof/) · [Judge guide](HACKATHON.md) · [Readiness and limitations](READINESS.md)

## Who uses it

A bounty maintainer can hand an unfinished payout file to a replacement worker. The two workers share the original payment IDs, the authorized payer and the deployment. They can reconcile the batch without sharing a worker checkpoint. Each recipient can check the receipt using the public payer and payment ID.

## How to run

Install Node.js 24.12+ with npm. Tested with Node 24.24.0. From the directory containing `package.json`, run

```sh
npm ci && npm run demo
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). No wallet, credentials, Rust installation or environment variables are required for the demo. Set `PORT` if necessary. The interface binds only to the loopback address. The standalone HTML in [docs](docs/index.html) is read-only playback.

1. **Recorded run** opens at the interruption. Click **Resume with worker B**, then **Retry payment #42**, then **Test changed terms**. Select any row for its receipt, or download the public evidence and CSV. These controls replay data captured on December 16.
2. **Check saved evidence** works locally after installation, even when RPC history expires. It checks all seven signed envelopes, the WASM and native asset, account setup, payment arguments, receipts and token events against the bundled packet. This checks internal consistency. A saved packet by itself cannot establish ledger inclusion.
3. **Verify on Testnet** checks that recorded run against Stellar RPC. This is a read-only network operation. If a hash falls outside RPC history, verification reports a partial result and exits with an error. The offline checks remain available.
4. **Live run** creates a fresh, disposable payer using Friendbot. Follow the buttons through setup, interruption, recovery, replay and conflict. Wait for each ledger to close. Funding and remote calls may take a few minutes. The lost handoff is staged. The Testnet transfers, extra signed transaction and conflict simulations are real.
   Choose **Verify this run** after the final simulation to check the four transactions from that session against RPC.
5. For a fresh run without the UI, run `npm run testnet`, then `npm run verify -- .retryproof/run.json`. The first command generates fresh IDs and recipients every time. Use the batch runner below to resume an existing manifest.

## What happened on Testnet

[Contract on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CDVJZ7FOSKQ6MXVZRVDOOPN2HGC7ZLLEE53GWCOUJBUQKCMFYBEMWB3Q)

```text
CDVJZ7FOSKQ6MXVZRVDOOPN2HGC7ZLLEE53GWCOUJBUQKCMFYBEMWB3Q
```

| Step | Ledger | Actual recipient credit | Evidence |
|---|---:|---:|---|
| Deploy | 6280409 | — | [Creation](https://stellar.expert/explorer/testnet/tx/8217ae03ae7aa62c52b8f801abcf0d14109b823cff6a9d6ca233a4d62c0a95e0) |
| Worker A pays #41 | 6280434 | 10 XLM | [Transfer](https://stellar.expert/explorer/testnet/tx/e7cf81af2c8b94a4ebe231cefeebddbdf56f6c772b043e3a1df2f993ac6f8d66) |
| Worker A pays #42 and stops | 6280435 | 20 XLM | [Transfer](https://stellar.expert/explorer/testnet/tx/3b0fe514592c350ffed9431a39af3376efe70c64c67a0bb0aac4d250cef1ffc3) |
| Worker B pays #43 | 6280439 | 30 XLM | [Transfer](https://stellar.expert/explorer/testnet/tx/69b6d6bb13e661e42c4d971f4fe6da783a5433c7ab303cc76a6d71103c91131d) |
| New signed call for #42 | 6280441 | 0 XLM | [Replay](https://stellar.expert/explorer/testnet/tx/937c12ce21fffa89767e4477b3f4f29ecd4d7206a6b701a5d7ca6712eb790dae) |

Each recipient started with 5 Testnet XLM for account creation. After settlement, balances were 15, 25 and 35. The replay returned the receipt from ledger 6280435 and emitted zero contract events. The three original calls together cost 0.3193503 XLM in Testnet fees. The replay cost 0.0003039 XLM. Total fees for these four calls were 0.3196542 XLM, excluding deployment and account creation. Fees vary. A second browser-driven run also credited 60 XLM and charged 0.3198711 XLM for those four calls.

The two negative cases changed the amount to 25 XLM and substituted another recipient. Both returned contract error 3 in simulation. Neither was broadcast. No rejected transaction hash is claimed.

## Why keep receipts on Stellar?

Resubmitting the same signed envelope already has sequence-number protection. The failure addressed here occurs when another process signs a **new** transaction for a business payment whose outcome is unknown. A transactional database can be a simpler solution for one service. This design is useful when two workers can agree on the original manifest and payer but cannot share a reliable checkpoint.

The [Stellar SDK discussion](https://github.com/stellar/js-stellar-sdk/issues/1599) and [MergePay issue](https://github.com/mergepay/mergepay-api/issues/101) document retry risks. The [Stellar Disbursement Platform](https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/api-reference/upload-disbursement-instructions) also uses payment identifiers. These are problem signals. No adoption, partnership or user interviews are claimed.

## Run your own Testnet manifest

The CSV accepts 1–100 rows with exactly `payout_id,recipient,amount_xlm`. Use lowercase 64-character random hex IDs generated once when creating the original file. Generate an ID with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Keep the file across retries. Use funded Testnet G addresses and positive amounts with up to seven fractional digits. The simple parser accepts unquoted fields only.

Try the included file in read-only mode using the original public payer. All three rows should be recovered while the deployment is available.

```sh
RETRYPROOF_TESTNET_PAYER=GDZXUBH4L3TAFRM6UUJ6IRPAGRE55D3RKH445TGCCDLXXXMFJCQU4KSX npm run batch -- evidence/jobs.csv
```

For a new Testnet batch, supply your own disposable Testnet signer's seed through the process environment as `RETRYPROOF_TESTNET_SECRET`. Never paste a seed into source, CLI arguments, the browser or chat. Pin its expected public key with `RETRYPROOF_TESTNET_PAYER`. Run `npm run batch -- jobs.csv` to preflight, then `npm run batch -- jobs.csv --send` only if the printed contract, payer and payments are correct. The runner checks every row before submitting, processes rows sequentially and stops on an error. Partial completion is possible. After an interruption, reconcile the same payer and original file. Never generate replacement IDs for unknown payments.

## Build and test

| Command | Purpose |
|---|---|
| `npm test` | Offline CSV validation, receipt handling, envelope signatures, XDR results, events and replay checks |
| `npm run build` | Strict TypeScript checks and a standalone React dashboard in `dist/index.html` |
| `npm run verify:offline` | Verify the bundled example without a network connection after installing dependencies |
| `npm run verify` | Compare deployed WASM, asset, receipts, signed calls and events with the primary run, then repeat both negative simulations |
| `npm run verify -- evidence/browser-run.json` | Check the second, UI-driven run |
| `cargo test --locked --manifest-path contract/Cargo.toml` | Rust tests using the Soroban host and an SDK-registered test asset |
| `npm run contract` | Build optimized WASM using Stellar CLI |
| `python3 test/browser.py` | Optional responsive smoke test after building, with Python Playwright and Chromium installed. Set `CHROME_BIN` to select an executable. Add `--live` for a new Testnet session. |

To reproduce the contract, use Rust 1.100.1, `rustup target add wasm32v1-none`, Stellar CLI 30.1.0 and the committed Cargo lockfile. The SDK requires the CLI to finalize the WASM specification. The CI recipe includes a checksum for the Linux CLI. Compare the output with `cmp contract/target/wasm32v1-none/release/retryproof.wasm evidence/retryproof.wasm`.

If Testnet resets, build the contract and run `npm run deploy`. This creates a separate deployment file under `.retryproof/deployment-<contract-id>.json`. Set `RETRYPROOF_DEPLOYMENT` to that file before running a **fresh** demo. Do not switch contracts for an existing batch. The recorded run stays bound to the original instance.

## Design and limitations

- `contract/src/lib.rs` stores one persistent receipt per payer and 32-byte ID. A constructor fixes the token address. The runner checks the network passphrase, WASM hash and native SAC before use. A successful first call requires payer authorization, transfers the amount, writes the receipt and emits a Paid event atomically. No owner can clear receipts. Each job is its own transaction.
- `src/network.ts` journals the transaction hash locally before submission. Submission alone never establishes success. A missing response triggers hash polling. An inconclusive result raises an error. Archived or unavailable reads fail closed. Receipt lifetimes are extended when created. There is no scheduled TTL maintenance or automated archival recovery service.
- `src/worker.ts` is a separate Node process. Worker A exits with code 42 after reporting the second successful settlement to the demo observer. Worker B gets only the deployment, original manifest, demo signer and run mode. It reads no observer history. The live browser session keeps its signer in memory. Closing the server discards that signer. For durable workflows use the CLI with your own Testnet signer.
- Only the **same network, same contract, same payer and same ID** are protected. This provides at-most-once settlement under that scope. It cannot force success, detect a duplicated business payment with a new ID, correct a wrong first authorization or stop direct transfers. Concurrent clients may also hit sequence conflicts. Rust tests cover both serialization orders, not a live multi-channel race.
- `evidence/` contains the deployment, exact WASM, example CSV, two run reports and seven raw RPC results for the primary deployment and run. Signed envelopes support offline consistency checks. Captured results alone cannot independently prove ledger inclusion. RPC history is bounded and Testnet may reset. For current evidence run the live verifier or generate a fresh run.
- Testnet payments and IDs are public. Use opaque IDs with no personal information. The local demo uses temporary accounts and no production key management. No mainnet mode is provided.

MIT license for project code. Bundled frontend dependencies retain the notices in `THIRD_PARTY.txt`.
