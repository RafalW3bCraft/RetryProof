import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compare, reconcile, requests, type Snapshot } from '../src/reconcile.ts';
import { csv, makeId } from '../src/jobs.ts';
import r from '../evidence/run.json' with { type: 'json' };
const snapshot = (): Snapshot => JSON.parse(readFileSync('test/receipts.json', 'utf8'));
const manifest = csv(r.jobs);
const input = requests(r.payer, manifest);
test('real Testnet snapshot is matched by key, regardless of row or response order', () => {
  const snap = snapshot();
  snap.entries.reverse();
  const q = requests(r.payer, csv([...r.jobs].reverse()));
  const report = compare(q, snap);
  assert.deepEqual(
    report.rows.map((x) => x.status),
    ['matched', 'matched', 'matched'],
  );
  assert.equal(report.matchedXlm, '60');
  assert.equal(report.rows[0].receipt?.ledger, r.resumed[2].receipt.ledger);
  assert.equal(report.ledger, snap.latestLedger);
});
test('changed amount, recipient, and absent ID remain distinguishable', () => {
  const jobs = structuredClone(r.jobs);
  jobs[0].amount = '1';
  jobs[1].recipient = jobs[0].recipient;
  jobs[2].id = makeId();
  const s = snapshot();
  s.entries.pop();
  const report = compare(requests(r.payer, csv(jobs)), s);
  assert.deepEqual(
    report.rows.map((x) => x.status),
    ['conflict', 'conflict', 'unresolved'],
  );
  assert.deepEqual(report.rows[0].differences, ['amount']);
  assert.deepEqual(report.rows[1].differences, ['recipient']);
  assert.equal(report.matchedXlm, '0');
  assert.equal(report.requestedXlm, '50.0000001');
});
test('unavailable or archived entries cannot be mistaken for an unpaid job', () => {
  const s = snapshot();
  s.entries[1].liveUntilLedgerSeq = s.latestLedger - 1;
  s.entries.splice(2, 1);
  assert.deepEqual(
    compare(input, s).rows.map((x) => x.status),
    ['unresolved', 'unresolved', 'matched'],
  );
});
test('missing contract, mismatched payload, duplicate keys or unrequested receipts fail closed', () => {
  for (const edit of [
    (s: Snapshot) => s.entries.shift(),
    (s: Snapshot) => s.entries.push(s.entries[1]),
    (s: Snapshot) => {
      s.entries[1].xdr = s.entries[2].xdr;
    },
    (s: Snapshot) => {
      s.entries[0].liveUntilLedgerSeq = 1;
    },
    (s: Snapshot) => {
      s.entries[2].key = 'unknown';
    },
    (s: Snapshot) => {
      s.latestLedger = 0;
    },
  ]) {
    const s = snapshot();
    edit(s);
    assert.throws(() => compare(input, s));
  }
});
test('CSV and payer are validated before any network read, up to 100 rows', () => {
  const jobs = Array.from({ length: 100 }, () => ({ ...r.jobs[1], id: makeId() }));
  assert.equal(requests(r.payer, csv(jobs)).keys.length, 101);
  assert.throws(() => requests(r.payer, csv([...jobs, r.jobs[0]])));
  assert.throws(() => requests(r.payer, csv([r.jobs[0], r.jobs[0]])));
  assert.throws(() => requests('S' + 'A'.repeat(55), manifest));
  assert.throws(() => requests(r.jobs[0].recipient, manifest));
});
test('live queries use read methods only and omit recipients and amounts', async () => {
  const calls: string[] = [];
  const result = await reconcile(input, async (method, params) => {
    calls.push(method);
    if (method === 'getNetwork') return { passphrase: 'Test SDF Network ; September 2015' };
    assert.deepEqual(params, { keys: input.keys });
    const expected = requests(
      r.payer,
      csv(r.jobs.map((j) => ({ ...j, amount: '1234', recipient: r.jobs[1].recipient }))),
    );
    assert.deepEqual(expected.keys, input.keys);
    return snapshot();
  });
  assert.equal(result.matchedXlm, '60');
  assert.deepEqual(calls, ['getNetwork', 'getLedgerEntries']);
});
test('wrong network and failed reads yield no reconciliation report', async () => {
  await assert.rejects(
    reconcile(input, async () => ({ passphrase: 'different' })),
    /network/i,
  );
  await assert.rejects(
    reconcile(input, async () => {
      throw new Error('offline');
    }),
    /offline/,
  );
});
