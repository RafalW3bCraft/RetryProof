import { Contract, Keypair, nativeToScVal } from '@stellar/stellar-sdk';
import { address, asset, idVal, simulate, submit, type Receipt, type TxProof } from './network.ts';
import type { Job } from './jobs.ts';
import assert from 'node:assert/strict';

export type Outcome = {
  status: 'paid' | 'recovered' | 'replayed';
  receipt: Receipt;
  proof?: TxProof;
};
function decode(value: unknown): Receipt {
  if (
    !value ||
    typeof value !== 'object' ||
    !('amount' in value) ||
    typeof value.amount !== 'bigint' ||
    !('recipient' in value) ||
    typeof value.recipient !== 'string' ||
    !('ledger' in value) ||
    typeof value.ledger !== 'number'
  )
    throw new Error('Unrecognized receipt');
  return { amount: String(value.amount), recipient: value.recipient, ledger: value.ledger };
}
export async function lookup(contract: string, payer: string, id: string): Promise<Receipt | null> {
  const raw = await simulate(
    payer,
    new Contract(contract).call('receipt', address(payer), idVal(id)),
  );
  return raw === null ? null : decode(raw);
}
export function payOp(contract: string, payer: string, job: Job) {
  return new Contract(contract).call(
    'pay',
    address(payer),
    idVal(job.id),
    address(job.recipient),
    nativeToScVal(BigInt(job.amount), { type: 'i128' }),
  );
}
export function match(job: Job, r: Receipt) {
  if (job.amount !== r.amount || job.recipient !== r.recipient)
    throw new Error('Conflict with immutable receipt for ' + job.id);
}
export async function pay(
  contract: string,
  key: Keypair,
  job: Job,
  forceReplay = false,
): Promise<Outcome> {
  const payer = key.publicKey();
  const prior = await lookup(contract, payer, job.id);
  if (prior) {
    match(job, prior);
    if (!forceReplay) return { status: 'recovered', receipt: prior };
  } else if (forceReplay) throw new Error('Replay requires a confirmed original receipt');
  const { value, proof } = await submit(key, [payOp(contract, payer, job)]);
  const receipt = decode(value);
  match(job, receipt);
  const paid = proof.events.filter((e) => e === contract + '/paid').length;
  if (prior) assert.deepEqual(receipt, prior);
  const transfers = proof.events.filter((e) => e === asset + '/transfer').length;
  const status = classifySettlement(paid, transfers, Boolean(prior), receipt.ledger, proof.ledger);
  return { status, receipt, proof };
}

/** A second worker can settle the job between the initial lookup and this call. */
export function classifySettlement(
  paid: number,
  transfers: number,
  known: boolean,
  original: number,
  current: number,
) {
  if (!known && paid === 1 && transfers === 1 && original === current) return 'paid';
  if (paid === 0 && transfers === 0 && original <= current) return 'replayed';
  throw new Error('Inconsistent settlement evidence. Reconcile by ID.');
}
