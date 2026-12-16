import {
  Address,
  Asset,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  StrKey,
  type Transaction,
  type xdr,
} from '@stellar/stellar-sdk';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';

export const server = new rpc.Server('https://soroban-testnet.stellar.org', { timeout: 30000 });
const networkPassphrase = Networks.TESTNET;
export const asset = Asset.native().contractId(networkPassphrase);
export const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const address = (s: string) => new Address(s).toScVal();
export function idVal(s: string) {
  assert(/^[a-f0-9]{64}$/.test(s), 'Payout ID must be 32 lowercase hex bytes');
  return nativeToScVal(Buffer.from(s, 'hex'));
}
export type Deployment = { contract: string; wasm: string; asset: string; network: string };
export type TxProof = { hash: string; ledger: number; fee: string; at: string; events: string[] };
export type Receipt = { ledger: number; recipient: string; amount: string };

export async function checkNetwork() {
  assert.equal((await server.getNetwork()).passphrase, networkPassphrase, 'Testnet required');
}
export async function readRetry<T>(read: () => Promise<T>, n = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await read();
    } catch (err) {
      if (i >= n) throw err;
      await sleep(1200 * i);
    }
  }
}
export async function funded() {
  await checkNetwork();
  const signer = Keypair.random();
  const pub = signer.publicKey();
  try {
    await server.requestAirdrop(pub, 'https://friendbot.stellar.org');
  } catch (err) {
    // Friendbot can time out after funding. Only check this same address.
    try {
      await readRetry(() => server.getAccount(pub));
    } catch {
      throw new Error('Friendbot funding unavailable. ' + (err as Error).message);
    }
  }
  await readRetry(() => server.getAccount(pub));
  return signer;
}
export async function balance(who: string) {
  return (await readRetry(() => server.getAccountEntry(who))).balance.toString();
}
export function proofOf(r: rpc.Api.GetSuccessfulTransactionResponse): TxProof {
  const events = r.events.contractEventsXdr.flat().map((e) => {
    const c = e.contractId ? StrKey.encodeContract(e.contractId.value) : '';
    const topic = e.body.v0.topics[0];
    return c + '/' + (topic ? String(scValToNative(topic)) : '');
  });
  return {
    hash: r.txHash,
    ledger: r.ledger,
    at: new Date(r.createdAt * 1000).toISOString(),
    fee: r.resultXdr.feeCharged.toString(),
    events,
  };
}
export async function confirm(h: string) {
  for (let tries = 0; tries < 36; tries++) {
    const r = await readRetry(() => server.getTransaction(h)).catch(() => {
      throw new Error(
        'Status unknown. RPC unavailable. Reconcile transaction ' + h + ' before proceeding.',
      );
    });
    if (r.status === 'SUCCESS') return r;
    if (r.status === 'FAILED')
      throw new Error('Transaction failed ' + h + ': ' + r.resultXdr.result.type);
    await sleep(1500);
  }
  throw new Error('Status unknown. Reconcile transaction ' + h + ' before proceeding.');
}
export async function draft(source: string, ops: xdr.Operation[]) {
  const b = new TransactionBuilder(await readRetry(() => server.getAccount(source)), {
    fee: '500',
    networkPassphrase,
  });
  for (const op of ops) b.addOperation(op);
  return b.setTimeout(180).build();
}
export async function submit(signer: Keypair, ops: xdr.Operation[], classic = false) {
  await checkNetwork();
  const raw = await draft(signer.publicKey(), ops);
  const tx: Transaction = classic ? raw : await server.prepareTransaction(raw);
  tx.sign(signer);
  const h = Buffer.from(tx.hash()).toString('hex');
  mkdirSync('.retryproof', { recursive: true, mode: 0o700 });
  appendFileSync(
    '.retryproof/attempts.ndjson',
    JSON.stringify({ hash: h, source: signer.publicKey(), at: new Date() }) + '\n',
    { mode: 0o600, flush: true },
  );
  console.error('Prepared transaction', h);
  const response = await server.sendTransaction(tx).catch(() => null);
  if (response && response.status !== 'PENDING' && response.status !== 'DUPLICATE') {
    throw new Error(
      'Submission ' +
        h +
        ' returned ' +
        response.status +
        ' ' +
        (response.errorResult?.result.type ?? ''),
    );
  }
  const result = await confirm(h);
  return {
    proof: proofOf(result),
    value: result.returnValue ? scValToNative(result.returnValue) : undefined,
  };
}
export async function simulate(source: string, op: xdr.Operation) {
  const tx = await draft(source, [op]);
  const sim = await readRetry(() => server.simulateTransaction(tx));
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  if (!sim.result || rpc.Api.isSimulationRestore(sim))
    throw new Error('Read unresolved. Check archival and restore state.');
  return scValToNative(sim.result.retval);
}
export async function validateDeployment(d: Deployment, source: string) {
  await checkNetwork();
  assert.equal(d.network, networkPassphrase);
  assert.equal(d.asset, asset);
  assert.equal(
    hash(await readRetry(() => server.getContractWasmByContractId(d.contract))),
    d.wasm,
    'WASM mismatch',
  );
  assert.equal(await simulate(source, new Contract(d.contract).call('asset')), asset, 'Wrong SAC');
}
export async function deploy() {
  const wasm = readFileSync('contract/target/wasm32v1-none/release/retryproof.wasm');
  const signer = await funded();
  const upload = await submit(signer, [Operation.uploadContractWasm({ wasm })]);
  const wasmHash = Buffer.from(upload.value);
  assert.equal(wasmHash.toString('hex'), hash(wasm));
  const created = await submit(signer, [
    Operation.createCustomContract({
      address: new Address(signer.publicKey()),
      wasmHash,
      salt: randomBytes(32),
      constructorArgs: [address(asset)],
    }),
  ]);
  const d = {
    network: networkPassphrase,
    contract: String(created.value),
    asset,
    wasm: hash(wasm),
    deployer: signer.publicKey(),
    upload: upload.proof,
    create: created.proof,
  };
  console.log(JSON.stringify(d, null, 2));
  await validateDeployment(d, signer.publicKey());
  writeFileSync(
    '.retryproof/deployment-' + d.contract + '.json',
    JSON.stringify(d, null, 2) + '\n',
  );
}
