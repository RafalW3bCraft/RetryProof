import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { requireComplete, validateRun } from '../src/verify.ts';
import { classifySettlement } from '../src/payout.ts';
import { idVal } from '../src/network.ts';
import type { Run } from '../src/demo.ts';
const read = (): Run => JSON.parse(readFileSync('evidence/run.json', 'utf8'));
test('a partial history cannot produce a successful live verification', () => {
  for (let n = 0; n < 4; n++) assert.throws(() => requireComplete(n), /Partial verification/);
  requireComplete(4);
});
test('reject tampering with recovered receipts, starting balances or job outcomes', () => {
  validateRun(read());
  let r = read();
  r.resumed[1].receipt.amount = '1';
  assert.throws(() => validateRun(r));
  r = read();
  r.start[0] = '70000000';
  assert.throws(() => validateRun(r));
  r = read();
  r.resumed[0].status = 'paid';
  assert.throws(() => validateRun(r));
});
test('a fresh call can recover a payment settled after its preflight', () => {
  assert.equal(classifySettlement(0, 0, false, 5, 6), 'replayed');
  assert.equal(classifySettlement(1, 1, false, 7, 7), 'paid');
  assert.throws(() => classifySettlement(1, 0, false, 7, 7));
  assert.throws(() => classifySettlement(1, 1, true, 7, 7));
  assert.throws(() => classifySettlement(0, 0, false, 8, 7));
});
test('strict ID decoding rejects trailing input and truncation', () => {
  const good = 'af'.repeat(32);
  idVal(good);
  for (const s of [good + '?', good + '0', good.slice(1), good.toUpperCase()])
    assert.throws(() => idVal(s));
});
