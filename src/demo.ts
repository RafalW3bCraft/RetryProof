import { Keypair, Operation } from '@stellar/stellar-sdk';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { csv, makeId, stroops, type Job } from './jobs.ts';
import {
  balance,
  funded,
  simulate,
  submit,
  validateDeployment,
  type Deployment,
  type TxProof,
} from './network.ts';
import { lookup, match, pay, payOp, type Outcome } from './payout.ts';

export const deployment = (
  path = process.env.RETRYPROOF_DEPLOYMENT || 'evidence/deployment.json',
): Deployment => JSON.parse(readFileSync(path, 'utf8'));
export type Run = {
  contract: string;
  payer: string;
  jobs: Job[];
  start: string[];
  setup: TxProof;
  first: Outcome[];
  resumed: Outcome[];
  replay?: Outcome;
  conflict?: string;
  recipientConflict?: string;
  afterStop: string[];
  afterResume: string[];
  afterReplay: string[];
  afterConflict: string[];
};
export function worker(
  secret: string,
  manifest: string,
  d: Deployment,
  interrupt: boolean,
): Promise<Outcome[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL('./worker.ts', import.meta.url))],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    let out = '',
      err = '';
    child.stdout.on('data', (b) => (out += b));
    child.stderr.on('data', (b) => {
      err += b;
      process.stderr.write(b);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      try {
        if (code !== (interrupt ? 42 : 0)) throw new Error('Worker stopped: ' + err.slice(-800));
        resolve(
          out
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line)),
        );
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.on('error', reject);
    child.stdin.end(JSON.stringify({ secret, manifest, deployment: d, interrupt }));
  });
}
export const balances = (jobs: Job[]) => Promise.all(jobs.map((j) => balance(j.recipient)));
export function delta(r: Run, values: string[]) {
  return values.map((v, i) => (BigInt(v) - BigInt(r.start[i])).toString());
}
export async function setup(d: Deployment, key: Keypair): Promise<Run> {
  const payer = key.publicKey();
  await validateDeployment(d, payer);
  const jobs = ['10', '20', '30'].map((n) => ({
    recipient: Keypair.random().publicKey(),
    id: makeId(),
    amount: stroops(n),
  }));
  const ops = jobs.map(({ recipient }) =>
    Operation.createAccount({ destination: recipient, startingBalance: '5' }),
  );
  const { proof } = await submit(key, ops, true);
  const start = await balances(jobs);
  return {
    contract: d.contract,
    payer,
    jobs,
    start,
    setup: proof,
    first: [],
    resumed: [],
    afterStop: [],
    afterResume: [],
    afterReplay: [],
    afterConflict: [],
  };
}
export async function expectConflict(r: Run, job: Job) {
  try {
    await simulate(r.payer, payOp(r.contract, r.payer, job));
  } catch (err) {
    const message = (err as Error).message;
    if (/Error\(Contract, #3\)/.test(message)) return 'Simulation rejected · Contract #3';
    throw err;
  }
  throw new Error('Contract unexpectedly accepted changed payment terms');
}
export async function stage(d: Deployment, key: Keypair, r: Run, action: string) {
  assert.equal(key.publicKey(), r.payer);
  assert.equal(r.contract, d.contract);
  const targets = r.jobs.map((j) => j.amount);
  if (action === 'interrupt') {
    r.first = await worker(key.secret(), csv(r.jobs), d, true);
    assert.deepEqual(
      r.first.map((o) => o.status),
      ['paid', 'paid'],
    );
    r.afterStop = await balances(r.jobs);
    assert.deepEqual(delta(r, r.afterStop), [targets[0], targets[1], '0']);
  } else if (action === 'resume') {
    r.resumed = await worker(key.secret(), csv(r.jobs), d, false);
    assert.deepEqual(
      r.resumed.map((o) => o.status),
      ['recovered', 'recovered', 'paid'],
    );
    r.afterResume = await balances(r.jobs);
    assert.deepEqual(delta(r, r.afterResume), targets);
  } else if (action === 'replay') {
    r.replay = await pay(d.contract, key, r.jobs[1], true);
    assert.notEqual(r.replay.proof!.hash, r.first[1].proof!.hash);
    assert.deepEqual(r.replay.receipt, r.first[1].receipt);
    r.afterReplay = await balances(r.jobs);
    assert.deepEqual(r.afterReplay, r.afterResume);
  } else if (action === 'conflict') {
    r.conflict = await expectConflict(r, { ...r.jobs[1], amount: stroops('25') });
    r.recipientConflict = await expectConflict(r, { ...r.jobs[1], recipient: r.jobs[0].recipient });
    r.afterConflict = await balances(r.jobs);
    assert.deepEqual(r.afterConflict, r.afterResume);
    for (const job of r.jobs) {
      const receipt = await lookup(d.contract, r.payer, job.id);
      assert(receipt);
      match(job, receipt);
    }
  } else throw new Error('Unknown stage');
}
export async function run(save: (r: Run) => void) {
  const d = deployment();
  const key = await funded();
  const result = await setup(d, key);
  save(result);
  for (const action of ['interrupt', 'resume', 'replay', 'conflict']) {
    console.log('Starting', action);
    await stage(d, key, result, action);
    save(result);
    console.log('Passed', action);
  }
  return result;
}
