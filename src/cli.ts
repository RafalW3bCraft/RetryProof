import { writeFileSync, readFileSync } from 'node:fs';
import { run } from './demo.ts';
import { deploy } from './network.ts';
import { csv } from './jobs.ts';

const cmd = process.argv[2];
if (cmd === 'deploy') await deploy();
else if (cmd === 'run') {
  const r = await run((r) =>
    writeFileSync('.retryproof/progress.json', JSON.stringify(r, null, 2) + '\n'),
  );
  writeFileSync('.retryproof/run.json', JSON.stringify(r, null, 2) + '\n');
  writeFileSync('.retryproof/jobs.csv', csv(r.jobs));
  console.log('Verified. Public evidence saved to .retryproof/run.json');
} else if (cmd === 'verify') {
  const { verify, verifySaved } = await import('./verify.ts');
  if (process.argv[3] === '--offline') {
    if (process.argv.length !== 4)
      throw new Error('Offline mode only checks the bundled evidence packet');
    const count = verifySaved();
    console.log(
      'Offline consistency checks passed. Seven signed envelopes, deployed WASM, setup, and ' +
        count +
        ' payment calls matched. No live ledger queries.',
    );
  } else await verify(JSON.parse(readFileSync(process.argv[3] ?? 'evidence/run.json', 'utf8')));
} else throw new Error('Use deploy, run or verify');
