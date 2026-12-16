import { Address, StrKey, scValToNative, xdr } from '@stellar/stellar-sdk/base';
import deployment from '../evidence/deployment.json' with { type: 'json' };
import { parseCsv, xlm } from './jobs.ts';

const endpoint = 'https://soroban-testnet.stellar.org';
const address = new Address(deployment.contract).toScAddress();
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export type Snapshot = {
  latestLedger: number;
  entries: {
    key: string;
    xdr: string;
    liveUntilLedgerSeq?: number;
    lastModifiedLedgerSeq: number;
  }[];
};
function keyFor(key: xdr.ScVal) {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: address,
      key,
      durability: xdr.ContractDataDurability.persistent,
    }),
  ).toXdr('base64');
}

// One consistent ledger read for the contract and up to 100 payer-scoped receipts.
export function requests(payer: string, text: string) {
  if (!StrKey.isValidEd25519PublicKey(payer))
    throw new Error('Enter a valid public Stellar payer address starting with G.');
  if (text.length > 32768) throw new Error('CSV exceeds 32 KB.');
  const jobs = parseCsv(text, payer);
  const account = new Address(payer).toScVal();
  const keys = [
    keyFor(xdr.ScVal.scvLedgerKeyContractInstance()),
    ...jobs.map(({ id }) =>
      keyFor(
        xdr.ScVal.scvVec([
          xdr.ScVal.scvSymbol('Paid'),
          account,
          xdr.ScVal.scvBytes(Uint8Array.from(id.match(/../g)!, (s) => parseInt(s, 16))),
        ]),
      ),
    ),
  ];
  return { payer, jobs, keys };
}
type Query = ReturnType<typeof requests>;
type Receipt = { recipient: string; amountXlm: string; ledger: number };
function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid Testnet receipt data.');
}
function readSnapshot(query: Query, snapshot: Snapshot) {
  const ledger = snapshot?.latestLedger;
  requireValid(Number.isSafeInteger(ledger) && ledger > 0 && Array.isArray(snapshot.entries));
  const wanted = new Set(query.keys);
  const values = new Map<string, xdr.ScVal>();
  for (const entry of snapshot.entries) {
    requireValid(wanted.delete(entry.key));
    const decoded = xdr.LedgerEntryData.fromXdr(entry.xdr, 'base64');
    requireValid(decoded.type === 'contractData');
    const data = decoded.contractData;
    requireValid(
      data.contract.toXdr('base64') === address.toXdr('base64') &&
        data.durability.value === xdr.ContractDataDurability.persistent.value &&
        keyFor(data.key) === entry.key,
    );
    requireValid(
      Number.isSafeInteger(entry.lastModifiedLedgerSeq) &&
        entry.lastModifiedLedgerSeq > 0 &&
        entry.lastModifiedLedgerSeq <= ledger,
    );
    // Missing liveness information and archived entries cannot establish a current result.
    if (
      typeof entry.liveUntilLedgerSeq === 'number' &&
      Number.isSafeInteger(entry.liveUntilLedgerSeq) &&
      entry.liveUntilLedgerSeq >= ledger
    )
      values.set(entry.key, data.val);
  }
  const instance = values.get(query.keys[0]);
  if (instance?.type !== 'scvContractInstance')
    throw new Error('The RetryProof instance is unavailable on Testnet.');
  const executable = instance.instance.executable;
  const assets = instance.instance.storage?.filter((x) => scValToNative(x.key) === 'asset');
  requireValid(
    executable.type === 'contractExecutableWasm' &&
      hex(executable.wasmHash.value) === deployment.wasm &&
      assets?.length === 1 &&
      scValToNative(assets[0].val) === deployment.asset,
  );
  return values;
}
export function compare(query: Query, snapshot: Snapshot) {
  const values = readSnapshot(query, snapshot);
  let matched = 0n,
    requested = 0n;
  const rows = query.jobs.map(({ id, recipient, amount }, i) => {
    requested += BigInt(amount);
    const val = values.get(query.keys[i + 1]);
    const differences: string[] = [];
    let receipt: Receipt | null = null;
    if (val) {
      requireValid(val.type === 'scvMap' && val.map?.length === 3);
      const recorded = scValToNative(val);
      requireValid(
        typeof recorded?.amount === 'bigint' &&
          recorded.amount > 0n &&
          recorded.amount <= 9223372036854775807n &&
          typeof recorded.recipient === 'string' &&
          StrKey.isValidEd25519PublicKey(recorded.recipient) &&
          Number.isSafeInteger(recorded.ledger) &&
          recorded.ledger > 0 &&
          recorded.ledger <= snapshot.latestLedger,
      );
      receipt = {
        recipient: recorded.recipient,
        amountXlm: xlm(String(recorded.amount)),
        ledger: recorded.ledger,
      };
      if (recorded.amount !== BigInt(amount)) differences.push('amount');
      if (recorded.recipient !== recipient) differences.push('recipient');
      if (!differences.length) matched += BigInt(amount);
    }
    const status: 'matched' | 'conflict' | 'unresolved' = !receipt
      ? 'unresolved'
      : differences.length
        ? 'conflict'
        : 'matched';
    return { id, recipient, amountXlm: xlm(amount), status, receipt, differences };
  });
  return {
    network: deployment.network,
    contract: deployment.contract,
    payer: query.payer,
    ledger: snapshot.latestLedger,
    requestedXlm: xlm(String(requested)),
    matchedXlm: xlm(String(matched)),
    rows,
  };
}
type Read = (
  method: 'getNetwork' | 'getLedgerEntries',
  params: { keys?: string[] },
) => Promise<unknown>;
const rpc: Read = async (method, params) => {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!response.ok) throw new Error('Stellar Testnet is unavailable. Try again later.');
  const payload = await response.json();
  if (payload.id !== 1 || payload.jsonrpc !== '2.0' || payload.error || !payload.result)
    throw new Error('Testnet did not return a complete response.');
  return payload.result;
};
export async function reconcile(query: Query, read: Read = rpc) {
  const network = (await read('getNetwork', {})) as { passphrase: string };
  if (network?.passphrase !== deployment.network)
    throw new Error('Unexpected network. Only Stellar Testnet is supported.');
  return compare(query, (await read('getLedgerEntries', { keys: query.keys })) as Snapshot);
}
