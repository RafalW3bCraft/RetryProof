import { Keypair } from '@stellar/stellar-sdk';
import { readFileSync } from 'node:fs';
import { deployment } from './demo.ts';
import { balance, validateDeployment } from './network.ts';
import { lookup, match, pay } from './payout.ts';
import { parseCsv, xlm } from './jobs.ts';

// Explicit Testnet-only integration for a maintainer bringing a stable manifest.
const [, , file, mode] = process.argv;
if (!file || ![undefined, '--send'].includes(mode))
  throw new Error('Usage: npm run batch -- jobs.csv [--send]');
const secret = process.env.RETRYPROOF_TESTNET_SECRET;
const key = secret ? Keypair.fromSecret(secret) : null;
const payer = key?.publicKey() ?? process.env.RETRYPROOF_TESTNET_PAYER;
if (mode && !process.env.RETRYPROOF_TESTNET_PAYER)
  throw new Error('Sending requires an explicit RETRYPROOF_TESTNET_PAYER matching the signer');
if (!payer || (!key && mode))
  throw new Error(
    'Provide RETRYPROOF_TESTNET_PAYER for preflight or RETRYPROOF_TESTNET_SECRET to sign.',
  );
if (process.env.RETRYPROOF_TESTNET_PAYER && payer !== process.env.RETRYPROOF_TESTNET_PAYER)
  throw new Error('Unexpected signer');
const d = deployment();
const rows = parseCsv(readFileSync(file, 'utf8'), payer);
await validateDeployment(d, payer);
console.log('Testnet XLM', d.contract, payer);
for (const job of rows) {
  await balance(job.recipient);
  const prior = await lookup(d.contract, payer, job.id);
  if (prior) match(job, prior);
  console.log(job.id, job.recipient, xlm(job.amount), prior ? 'recovered' : 'pending');
}
if (!mode) console.log('Preflight only. No submissions.');
if (mode === '--send' && key)
  for (const job of rows) {
    const result = await pay(d.contract, key, job);
    console.log(JSON.stringify({ id: job.id, ...result }));
  }
