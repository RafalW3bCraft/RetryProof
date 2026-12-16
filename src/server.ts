import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Keypair } from '@stellar/stellar-sdk';
import { funded } from './network.ts';
import { deployment, setup, stage, type Run } from './demo.ts';
import { verify, verifySaved } from './verify.ts';

const port = Number(process.env.PORT || 4173);
const host = '127.0.0.1:' + port;
const d = deployment();
const steps = ['setup', 'interrupt', 'resume', 'replay', 'conflict'];
let active: Run | undefined;
let key: Keypair | undefined;
let position = 0;
let working = false;
let session = randomUUID();
let failure = '';
const state = () => ({ session, position, working, failure, run: active, contract: d.contract });
const html = readFileSync('dist/index.html', 'utf8');
const nonce = randomUUID();
const page = html.replace('<script type="module"', '<script nonce="' + nonce + '" type="module"');
createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; connect-src 'self' https://soroban-testnet.stellar.org; style-src 'self' 'unsafe-inline'; script-src 'nonce-" +
      nonce +
      "'; font-src 'self' data:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
  );
  const send = (code: number, obj: unknown) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  if (req.headers.host !== host) return send(403, { error: 'Use the printed local address' });
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(page);
    return;
  }
  if (req.method === 'GET' && req.url === '/state') return send(200, state());
  if (
    req.method !== 'POST' ||
    req.headers.origin !== 'http://' + host ||
    req.headers['x-session'] !== session
  )
    return send(403, { error: 'Refresh the local session' });
  if (working) return send(409, { error: 'Operation in progress' });
  const action = req.url?.slice(1);
  if (action === 'reset') {
    active = undefined;
    key = undefined;
    position = 0;
    failure = '';
    session = randomUUID();
    return send(200, state());
  }
  const checking = action === 'verify' || action === 'verify-saved' || action === 'verify-current';
  if (action === 'verify-current' && (position !== steps.length || !active || failure))
    return send(409, { error: 'Complete the current Testnet session before verifying it.' });
  if (!checking && (action !== steps[position] || position >= steps.length || failure))
    return send(409, { error: 'Step unavailable. Refresh to inspect state.' });
  working = true;
  try {
    if (action === 'verify-saved') return send(200, { count: verifySaved() });
    if (action === 'verify-current') return send(200, { count: await verify(active!) });
    if (action === 'verify') {
      const count = await verify(JSON.parse(readFileSync('evidence/run.json', 'utf8')));
      return send(200, { count });
    }
    if (position === 0) {
      key = await funded();
      active = await setup(d, key);
    } else {
      await stage(d, key!, active!, action!);
    }
    position++;
    writeFileSync('.retryproof/' + session + '.json', JSON.stringify(active, null, 2) + '\n');
    working = false;
    send(200, state());
  } catch (e) {
    const error = String((e as Error).message).slice(0, 750);
    if (!checking) failure = error;
    console.error(error);
    send(502, { error });
  } finally {
    working = false;
  }
}).listen(port, '127.0.0.1', () => console.log('RetryProof • http://' + host));
