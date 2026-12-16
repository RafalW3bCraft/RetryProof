import assert from 'node:assert/strict';
import {
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
  StrKey,
  xdr,
} from '@stellar/stellar-sdk';
import { deployment, delta, expectConflict, type Run } from './demo.ts';
import { lookup, match, payOp } from './payout.ts';
import { readFileSync } from 'node:fs';
import {
  hash,
  type TxProof,
  proofOf,
  server,
  validateDeployment,
  readRetry,
  asset,
} from './network.ts';
import { stroops, csv, parseCsv } from './jobs.ts';

export function requireComplete(count: number) {
  if (count !== 4)
    throw new Error(
      'Partial verification. Receipts match but only ' +
        count +
        '/4 transactions remain available. Use npm run verify:offline for the saved demo or run a fresh Testnet demo.',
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

  let previous = r.setup.ledger;
  assert(Number.isSafeInteger(previous) && previous > 0);
  for (const record of records) {
    const proof = record.proof!;
    assert(/^[a-f0-9]{64}$/.test(proof.hash));
    assert(
      Number.isSafeInteger(proof.ledger) && proof.ledger > previous,
      'Unexpected ledger order',
    );
    previous = proof.ledger;
  }
  assert.deepEqual(parseCsv(csv(r.jobs), r.payer), r.jobs);
  assert.equal(r.conflict, 'Simulation rejected · Contract #3');
  assert.equal(r.recipientConflict, 'Simulation rejected · Contract #3');
  return records;
}

// Check actual token and application payloads, not just event counts.
export function checkEvents(r: Run, index: number, events: xdr.ContractEvent[]) {
  assert.equal(events.length, index === 3 ? 0 : 2, 'Unexpected event count');
  if (index === 3) return;
  const j = r.jobs[index];
  const [token, paid] = events;
  assert.equal(StrKey.encodeContract(token.contractId!.value), asset);
  assert.equal(StrKey.encodeContract(paid.contractId!.value), r.contract);
  assert.deepEqual(
    token.body.v0.topics.map((t) => scValToNative(t)),
    ['transfer', r.payer, j.recipient, 'native'],
  );
  assert.equal(scValToNative(token.body.v0.data), BigInt(j.amount));
  const topics = paid.body.v0.topics.map((t) => scValToNative(t));
  assert.equal(topics.length, 3);
  assert.equal(topics[0], 'paid');
  assert.equal(topics[1], r.payer);
  assert.equal(Buffer.from(topics[2]).toString('hex'), j.id);
  assert.deepEqual(scValToNative(paid.body.v0.data), {
    recipient: j.recipient,
    amount: BigInt(j.amount),
  });
}

function signedEnvelope(encoded: string, signer: string, digest: string) {
  const envelope = TransactionBuilder.fromXDR(encoded, Networks.TESTNET);
  assert('source' in envelope && envelope.source === signer);
  assert.equal(Buffer.from(envelope.hash()).toString('hex'), digest);
  assert.equal(envelope.signatures.length, 1);
  assert(
    Keypair.fromPublicKey(signer).verify(envelope.hash(), envelope.signatures[0].signature.value),
  );
  return envelope;
}
function checkPayment(
  r: Run,
  index: number,
  encoded: string,
  meta: xdr.TransactionMeta,
  events: xdr.ContractEvent[],
) {
  const job = r.jobs[index === 3 ? 1 : index];
  const record = [r.first[0], r.first[1], r.resumed[2], r.replay!][index];
  const envelope = signedEnvelope(encoded, r.payer, record.proof!.hash);
  assert.equal(envelope.operations.length, 1);
  const op = envelope.operations[0];
  const expected = Operation.fromXDRObject(payOp(r.contract, r.payer, job));
  assert(op.type === 'invokeHostFunction' && expected.type === 'invokeHostFunction');
  assert(!op.source || op.source === r.payer);
  assert.equal(op.func.toXdr('base64'), expected.func.toXdr('base64'));
  assert(meta.type === 'v4' && meta.v4.operations.length === 1);
  assert.deepEqual(
    events.map((e) => e.toXdr('base64')),
    meta.v4.operations[0].events.map((e) => e.toXdr('base64')),
  );
  checkEvents(r, index, events);
  const value = meta.v4.sorobanMeta?.returnValue;
  assert(value);
  assert.deepEqual(scValToNative(value), {
    ...record.receipt,
    amount: BigInt(record.receipt.amount),
  });
}

export type Capture = {
  txHash: string;
  status: string;
  ledger: number;
  createdAt: string;
  envelopeXdr: string;
  resultMetaXdr: string;
  resultXdr: string;
  events: { contractEventsXdr: string[][] };
};

// This checks a saved packet for internal consistency. Only RPC can attest to current network state.
export function verifyCapture(r: Run, raw: Capture[]) {
  const records = validateRun(r);
  const d = JSON.parse(readFileSync('evidence/deployment.json', 'utf8'));
  assert.equal(d.network, Networks.TESTNET);
  assert.equal(d.contract, r.contract);
  assert.equal(d.asset, asset);
  const wasm = readFileSync('evidence/retryproof.wasm');
  assert.equal(hash(wasm), d.wasm);
  const proofs: TxProof[] = [d.upload, d.create, r.setup, ...records.map((o) => o.proof!)];
  assert.equal(raw.length, proofs.length);
  assert.equal(new Set(raw.map((t) => t.txHash)).size, proofs.length);
  raw.forEach((tx, i) => {
    const proof = proofs[i];
    assert.equal(tx.status, 'SUCCESS');
    assert.equal(tx.txHash, proof.hash);
    assert.equal(tx.ledger, proof.ledger);
    assert.equal(new Date(Number(tx.createdAt) * 1000).toISOString(), proof.at);
    const result = xdr.TransactionResult.fromXdr(tx.resultXdr, 'base64');
    assert.equal(result.result.type, 'txSuccess');
    assert.equal(result.feeCharged.toString(), proof.fee);
    const meta = xdr.TransactionMeta.fromXdr(tx.resultMetaXdr, 'base64');
    assert(meta.type === 'v4');
    const events = meta.v4.operations.flatMap((o) => o.events);
    assert.deepEqual(
      events.map((e) => e.toXdr('base64')),
      tx.events.contractEventsXdr.flat(),
    );
    assert.deepEqual(
      events.map(
        (e) =>
          StrKey.encodeContract(e.contractId!.value) + '/' + scValToNative(e.body.v0.topics[0]),
      ),
      proof.events,
    );
    if (i >= 3) return checkPayment(r, i - 3, tx.envelopeXdr, meta, events);
    const envelope = signedEnvelope(tx.envelopeXdr, i < 2 ? d.deployer : r.payer, proof.hash);
    if (i === 2) {
      assert.equal(envelope.operations.length, 3);
      envelope.operations.forEach((op, n) => {
        assert(op.type === 'createAccount' && !op.source);
        assert.equal(op.destination, r.jobs[n].recipient);
        assert.equal(stroops(op.startingBalance), r.start[n]);
      });
      return;
    }
    assert.equal(envelope.operations.length, 1);
    const op = envelope.operations[0];
    assert(op.type === 'invokeHostFunction');
    const returned = scValToNative(meta.v4.sorobanMeta!.returnValue!);
    if (i === 0) {
      assert(op.func.type === 'hostFunctionTypeUploadContractWasm');
      assert.equal(hash(op.func.wasm), d.wasm);
      assert.equal(Buffer.from(returned).toString('hex'), d.wasm);
    } else {
      assert(op.func.type === 'hostFunctionTypeCreateContractV2');
      const args = op.func.createContractV2;
      assert(args.executable.type === 'contractExecutableWasm');
      assert.equal(Buffer.from(args.executable.wasmHash.value).toString('hex'), d.wasm);
      assert.deepEqual(
        args.constructorArgs.map((x) => scValToNative(x)),
        [asset],
      );
      assert.equal(returned, r.contract);
    }
  });
  return records.length;
}

export function verifySaved() {
  const load = (file: string) => JSON.parse(readFileSync('evidence/' + file + '.json', 'utf8'));
  return verifyCapture(load('run'), load('rpc'));
}
export async function verify(r: Run) {
  const records = validateRun(r);
  const original = deployment('evidence/deployment.json');
  const d = r.contract === original.contract ? original : deployment();
  assert.equal(d.contract, r.contract);
  await validateDeployment(d, r.payer);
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
    checkPayment(
      r,
      i,
      tx.envelopeXdr.toXdr('base64'),
      tx.resultMetaXdr,
      tx.events.contractEventsXdr.flat(),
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
