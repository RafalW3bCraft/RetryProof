// The child receives only the original manifest, contract and ephemeral Testnet signer via stdin.
import { Keypair } from '@stellar/stellar-sdk';
import { parseCsv } from './jobs.ts';
import { pay } from './payout.ts';
import { balance, validateDeployment } from './network.ts';

try {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const { secret, manifest, deployment, interrupt } = JSON.parse(input);
  const signer = Keypair.fromSecret(secret);
  const jobs = parseCsv(manifest, signer.publicKey());
  await validateDeployment(deployment, signer.publicKey());
  await Promise.all([...new Set(jobs.map((j) => j.recipient))].map(balance));
  for (let i = 0; i < jobs.length; i++) {
    const result = await pay(deployment.contract, signer, jobs[i]);
    // The external observer can inspect the hash even when the worker never checkpoints row 2.
    console.log(JSON.stringify({ i, ...result }));
    if (interrupt && i === 1) {
      process.exitCode = 42;
      break;
    }
  }
} catch (err) {
  console.error((err as Error).message.slice(0, 800));
  process.exitCode = 1;
}
