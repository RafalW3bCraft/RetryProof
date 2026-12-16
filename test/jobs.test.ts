import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { csv, header, makeId, parseCsv, stroops, xlm } from '../src/jobs.ts';
import { match } from '../src/payout.ts';
import { readRetry } from '../src/network.ts';
import type { Run } from '../src/demo.ts';

const r: Run = JSON.parse(readFileSync('evidence/run.json', 'utf8'));
const job = r.jobs[0];
test('exact round-trip down to one stroop, including maximum signed i64', () => {
  for (const x of ['0.0000001', '1', '42.0000333', '922337203685.4775807'])
    assert.equal(xlm(stroops(x)), x);
  assert.equal(stroops('1.0000000'), '10000000');
});
test('invalid monetary input fails closed', () => {
  for (const x of [
    '0',
    '0.0000000',
    '-1',
    '1e5',
    'NaN',
    '1.00000001',
    ' 1',
    '01',
    '922337203685.4775808',
  ])
    assert.throws(() => stroops(x));
});
test('a CSV round trip preserves exact IDs and amounts across row order and CRLF', () => {
  const reversed = r.jobs.slice().reverse();
  assert.deepEqual(parseCsv(csv(reversed).replaceAll('\n', '\r\n'), r.payer), reversed);
  assert.deepEqual(parseCsv(readFileSync('evidence/jobs.csv', 'utf8'), r.payer), r.jobs);
});
test('reject duplicate IDs, bad public keys, self, missing columns and malformed IDs', () => {
  for (const text of [
    csv([job, job]),
    csv([{ ...job, recipient: r.payer }]),
    csv([{ ...job, recipient: 'GINVALID' }]),
    csv([{ ...job, id: 'abc' }]),
    header,
    header + '\n1,1',
    'wrong\n' + csv([job]),
  ])
    assert.throws(() => parseCsv(text, r.payer));
});
test('one recipient may have multiple independent IDs', () => {
  const jobs = [job, { ...job, id: makeId() }];
  assert.deepEqual(parseCsv(csv(jobs), r.payer), jobs);
});
test('changed terms cannot pass client reconciliation', () => {
  const receipt = r.first[0].receipt;
  match(job, receipt);
  assert.throws(() => match({ ...job, amount: '99' }, receipt));
  assert.throws(() => match({ ...job, recipient: Keypair.random().publicKey() }, receipt));
});
test('an unavailable ledger is an error, never an unpaid receipt', async () => {
  await assert.rejects(
    () =>
      readRetry(async () => {
        throw new Error('RPC offline');
      }, 1),
    /RPC offline/,
  );
});
