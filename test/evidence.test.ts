import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  Networks,
  TransactionBuilder,
  xdr,
  scValToNative,
  Keypair,
  StrKey,
} from '@stellar/stellar-sdk';
import { hash, asset } from '../src/network.ts';
import { delta, type Run } from '../src/demo.ts';

const r: Run = JSON.parse(readFileSync('evidence/run.json', 'utf8'));
const d = JSON.parse(readFileSync('evidence/deployment.json', 'utf8'));
const raw = JSON.parse(readFileSync('evidence/rpc.json', 'utf8')) as {
  txHash: string;
  ledger: number;
  envelopeXdr: string;
  resultXdr: string;
  resultMetaXdr: string;
  events: { contractEventsXdr: string[][] };
  status: string;
}[];
const records = [r.first[0], r.first[1], r.resumed[2], r.replay!];
test('the included WASM matches the published deployment', () => {
  assert.equal(hash(readFileSync('evidence/retryproof.wasm')), d.wasm);
  assert.equal(r.contract, d.contract);
  assert.equal(d.asset, asset);
});
test('all seven captured Testnet envelopes have matching hashes and valid signatures', () => {
  const proofs = [d.upload, d.create, r.setup, ...records.map((o) => o.proof!)];
  assert.equal(raw.length, 7);
  assert.equal(new Set(raw.map((t) => t.txHash)).size, 7);
  raw.forEach((record, i) => {
    const tx = TransactionBuilder.fromXDR(record.envelopeXdr, Networks.TESTNET);
    assert('source' in tx);
    assert.equal(tx.source, i < 2 ? d.deployer : r.payer);
    assert(Keypair.fromPublicKey(tx.source).verify(tx.hash(), tx.signatures[0].signature.value));
    assert.equal(Buffer.from(tx.hash()).toString('hex'), record.txHash);
    assert.equal(record.txHash, proofs[i].hash);
    assert.equal(record.ledger, proofs[i].ledger);
    const result = xdr.TransactionResult.fromXdr(record.resultXdr, 'base64');
    assert.equal(result.result.type, 'txSuccess');
    assert.equal(String(result.feeCharged), proofs[i].fee);
  });
});
test('native transfer and paid topics bind the three recipients and IDs, replay emits neither', () => {
  raw.slice(3).forEach((record, i) => {
    const j = r.jobs[i === 3 ? 1 : i];
    const events = record.events.contractEventsXdr
      .flat()
      .map((encoded) => xdr.ContractEvent.fromXdr(encoded, 'base64'));
    assert.equal(events.length, i === 3 ? 0 : 2);
    if (i !== 3) {
      const [token, paid] = events;
      assert.equal(StrKey.encodeContract(token.contractId!.value), asset);
      assert.equal(StrKey.encodeContract(paid.contractId!.value), r.contract);
      assert.deepEqual(
        token.body.v0.topics.map((x) => scValToNative(x)),
        ['transfer', r.payer, j.recipient, 'native'],
      );
      assert.equal(scValToNative(token.body.v0.data), BigInt(j.amount));
      const [name, payer, id] = paid.body.v0.topics.map((x) => scValToNative(x));
      assert.equal(name, 'paid');
      assert.equal(payer, r.payer);
      assert.equal(Buffer.from(id).toString('hex'), j.id);
      assert.deepEqual(scValToNative(paid.body.v0.data), {
        recipient: j.recipient,
        amount: BigInt(j.amount),
      });
    }
    const meta = xdr.TransactionMeta.fromXdr(record.resultMetaXdr, 'base64');
    assert(meta.type === 'v4');
    const returned = scValToNative(meta.v4.sorobanMeta!.returnValue!);
    assert.deepEqual({ ...returned, amount: String(returned.amount) }, records[i].receipt);
  });
});
test('recovery reuses both receipts and resolves the only queued job', () => {
  assert.deepEqual(
    r.resumed.map((o) => o.status),
    ['recovered', 'recovered', 'paid'],
  );
  assert.deepEqual(r.replay!.receipt, r.first[1].receipt);
  assert.deepEqual(delta(r, r.afterStop), ['100000000', '200000000', '0']);
  assert.deepEqual(
    delta(r, r.afterResume),
    r.jobs.map((j) => j.amount),
  );
  assert.deepEqual(r.afterResume, r.afterReplay);
  assert.deepEqual(r.afterResume, r.afterConflict);
});
