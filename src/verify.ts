import assert from 'node:assert/strict';
import {
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
} from '@stellar/stellar-sdk';
import { deployment, delta, expectConflict, type Run } from './demo.ts';
import { lookup, match, payOp } from './payout.ts';
import { proofOf, server, validateDeployment, readRetry, asset } from './network.ts';
import { stroops } from './jobs.ts';

export function requireComplete(count: number) {
  if (count !== 4)
    throw new Error(
      'Partial verification. Receipts match but only ' +
        count +
        '/4 transactions remain available. Use npm test for captured evidence or run a fresh Testnet demo.',
    );
}
export function validateRun(r: Run) {
  assert.deepEqual(
    r.first.map((o) => o.status),
    ['paid', 'paid'],
  );
  assert.deepEqual(
    r.resumed.map((o) => o.status),
    ['recovered', 'recovered', 'paid'],
  );
  assert.equal(r.replay?.status, 'replayed');
  assert.equal(r.start.length, 3);
  assert.deepEqual(r.start, ['50000000', '50000000', '50000000']);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(r.resumed[i].receipt, r.first[i].receipt);
    assert(!r.resumed[i].proof);
  }
  assert.deepEqual(r.replay.receipt, r.first[1].receipt);
  const receipts = [r.first[0], r.first[1], r.resumed[2]];
  receipts.forEach((o, i) => {
    match(r.jobs[i], o.receipt);
    assert.equal(o.receipt.ledger, o.proof!.ledger);
    assert(o.proof!.ledger > r.setup.ledger);
  });
  assert(r.replay.proof!.ledger > r.first[1].receipt.ledger);
  for (const o of [...receipts, r.replay]) assert(/^[a-f0-9]{64}$/.test(o.proof!.hash));
}
export async function verify(r: Run) {
  validateRun(r);
  const original = deployment('evidence/deployment.json');
  const d = r.contract === original.contract ? original : deployment();
  assert.equal(d.contract, r.contract);
  await validateDeployment(d, r.payer);
  assert.equal(r.jobs.length, 3);
  assert.deepEqual(
    r.jobs.map((j) => j.amount),
    ['10', '20', '30'].map(stroops),
  );
  assert.equal(new Set(r.jobs.map((j) => j.id)).size, 3);
  assert.equal(new Set(r.jobs.map((j) => j.recipient)).size, 3);
  assert.deepEqual(delta(r, r.afterStop), [stroops('10'), stroops('20'), '0']);
  assert.deepEqual(
    delta(r, r.afterResume),
    r.jobs.map((j) => j.amount),
  );
  assert.deepEqual(r.afterReplay, r.afterResume);
  assert.deepEqual(r.afterConflict, r.afterReplay);
  assert(r.replay);
  const records = [r.first[0], r.first[1], r.resumed[2], r.replay];
  assert.equal(new Set(records.map((x) => x.proof!.hash)).size, 4);
  let found = 0;
  for (const [i, record] of records.entries()) {
    const j = r.jobs[i === 3 ? 1 : i];
    const receipt = await lookup(d.contract, r.payer, j.id);
    assert(receipt);
    match(j, receipt);
    assert.deepEqual(receipt, record.receipt);
    const h = record.proof!.hash;
    const tx = await readRetry(() => server.getTransaction(h));
    if (tx.status === 'NOT_FOUND' && record.proof!.ledger < tx.oldestLedger) {
      console.warn('Outside RPC history. Receipt matches, transaction unavailable:', h);
      continue;
    }
    assert(
      tx.status === rpc.Api.GetTransactionStatus.SUCCESS,
      'Missing or failed transaction ' + h,
    );
    assert.deepEqual(proofOf(tx), record.proof);
    const envelope = TransactionBuilder.fromXDR(tx.envelopeXdr.toXdr('base64'), Networks.TESTNET);
    assert('source' in envelope);
    assert.equal(envelope.source, r.payer);
    assert.equal(Buffer.from(envelope.hash()).toString('hex'), h);
    assert.equal(envelope.operations.length, 1);
    assert(
      Keypair.fromPublicKey(r.payer).verify(
        envelope.hash(),
        envelope.signatures[0].signature.value,
      ),
    );
    const op = envelope.operations[0];
    const expected = Operation.fromXDRObject(payOp(d.contract, r.payer, j));
    assert(op.type === 'invokeHostFunction' && expected.type === 'invokeHostFunction');
    assert.equal(op.func.toXdr('base64'), expected.func.toXdr('base64'));
    assert.equal(
      record.proof!.events.filter((t) => t === d.contract + '/paid').length,
      i === 3 ? 0 : 1,
    );
    assert.equal(
      record.proof!.events.filter((t) => t === asset + '/transfer').length,
      i === 3 ? 0 : 1,
    );
    assert(tx.returnValue);
    const result = scValToNative(tx.returnValue);
    assert.deepEqual(
      { recipient: result.recipient, amount: String(result.amount), ledger: result.ledger },
      receipt,
    );
    console.log(i === 3 ? 'Replay, no transfer' : 'Verified payout', h);
    found++;
  }
  await expectConflict(r, { ...r.jobs[1], amount: stroops('25') });
  await expectConflict(r, { ...r.jobs[1], recipient: r.jobs[0].recipient });
  requireComplete(found);
  console.log(
    'Verified contract, three live receipts and both conflict simulations.',
    found,
    'of 4 transactions verified.',
  );
  return found;
}
