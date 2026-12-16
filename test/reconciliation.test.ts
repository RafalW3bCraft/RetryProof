import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateRun, verifyCapture, checkEvents, type Capture } from '../src/verify.ts';
import type { Run } from '../src/demo.ts';
import { xdr } from '@stellar/stellar-sdk';
const load = <T>(name: string): T => JSON.parse(readFileSync('evidence/' + name + '.json', 'utf8'));
const report = () => load<Run>('run');
const captures = () => load<Capture[]>('rpc');

test('the saved packet can be checked without an RPC connection', () => {
  assert.equal(verifyCapture(report(), captures()), 4);
});
test('the offline check rejects a substituted envelope or stale receipt metadata', () => {
  for (const field of ['envelopeXdr', 'resultMetaXdr', 'resultXdr'] as const) {
    const txs = captures();
    txs[4][field] = txs[6][field];
    assert.throws(() => verifyCapture(report(), txs));
  }
});
test('a missing packet, altered fee, or substituted setup cannot pass', () => {
  assert.throws(() => verifyCapture(report(), captures().slice(1)));
  const r = report();
  r.replay!.proof!.fee = '0';
  assert.throws(() => verifyCapture(r, captures()));
  const q = report();
  q.setup.hash = 'ab'.repeat(32);
  assert.throws(() => verifyCapture(q, captures()));
});
test('two events with correct names but another payment are not evidence', () => {
  const r = report();
  const eventPair = (i: number) =>
    captures()
      [i].events.contractEventsXdr.flat()
      .map((s) => xdr.ContractEvent.fromXdr(s, 'base64'));
  const [transfer, paid] = eventPair(4);
  const [otherTransfer, otherPaid] = eventPair(3);
  checkEvents(r, 1, [transfer, paid]);
  assert.throws(() => checkEvents(r, 1, [otherTransfer, paid]));
  assert.throws(() => checkEvents(r, 1, [transfer, otherPaid]));
  assert.throws(() => checkEvents(r, 3, [paid]));
  assert.throws(() => checkEvents(r, 1, [transfer, paid, transfer]));
  r.jobs[1].amount = '1';
  assert.throws(() => checkEvents(r, 1, [transfer, paid]));
});
test('reject an impossible ledger order even if matching receipt fields are edited together', () => {
  const r = report();
  r.replay!.proof!.ledger = r.resumed[2].receipt.ledger - 1;
  assert.throws(() => validateRun(r));
});
test('do not certify omitted or misleading simulation outcomes', () => {
  const r = report();
  delete r.conflict;
  assert.throws(() => validateRun(r));
  const q = report();
  q.recipientConflict = 'Accepted';
  assert.throws(() => validateRun(q));
});
test('reject a modified checkpoint balance or duplicated ID before network access', () => {
  const r = report();
  r.afterStop[2] = '1';
  assert.throws(() => validateRun(r));
  const q = report();
  q.jobs[1].id = q.jobs[0].id;
  assert.throws(() => validateRun(q));
});
