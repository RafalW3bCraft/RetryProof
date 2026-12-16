import React, { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleCheck,
  Copy,
  Download,
  FileText,
  LoaderCircle,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  TriangleAlert,
  Unplug,
  WifiOff,
} from 'lucide-react';
import example from '../evidence/run.json';
import deployment from '../evidence/deployment.json' with { type: 'json' };
import type { Run } from '../src/demo.ts';
import type { TxProof } from '../src/network.ts';
import './style.css';
import { ReceiptCheck } from './ReceiptCheck.tsx';

const standalone = location.protocol === 'file:' || location.hostname !== '127.0.0.1';
const steps = ['Setup', 'Interruption', 'Recovery', 'Replay', 'Conflict'];
const verbs = ['setup', 'interrupt', 'resume', 'replay', 'conflict'];
const labels = [
  'Create test accounts',
  'Interrupt after #42',
  'Resume with worker B',
  'Retry payment #42',
  'Test changed terms',
];
const titles = [
  'Prepare a payout batch',
  'Three jobs ready',
  'Worker A stopped',
  'Batch recovered',
  'No duplicate transfer',
  'Changed terms rejected',
];
const notes = [
  'Create a temporary Testnet payer and three recipients. No wallet or real funds are needed.',
  'Worker A will stop after the second payment settles. Its confirmation will be hidden from the next worker.',
  'The second confirmation is missing. Worker B gets the original CSV and no worker history. It can read the receipts on Stellar.',
  'Worker B found two receipts and paid only #43. The next test sends #42 again in a freshly signed transaction.',
  'A new transaction returned the original receipt. It emitted no transfer event. Now try 25 XLM or a different recipient on #42.',
  'Both simulations returned contract error #3. The original 20 XLM receipt is unchanged. No conflicting transaction was submitted.',
];
const shrink = (s: string) => s.slice(0, 7) + '…' + s.slice(-5);
const unit = (s: string) => Number(BigInt(s)) / 1e7;
const explorer = 'https://stellar.expert/explorer/testnet/';
const fmt = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 7 });
type State = {
  contract: string;
  session: string;
  position: number;
  working: boolean;
  run?: Run;
  failure?: string;
};
function download(data: string, file: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob([data], { type: file.endsWith('csv') ? 'text/csv' : 'application/json' }),
  );
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function Code({ name, value }: { name: string; value: string }) {
  const [copied, set] = useState(false);
  return (
    <div className="code">
      <small>{name}</small>
      <button
        title={value}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            set(true);
            setTimeout(() => set(false), 1400);
          } catch {
            window.prompt(name, value);
          }
        }}
      >
        <span>{value}</span>
        {copied ? <Check /> : <Copy />}
      </button>
    </div>
  );
}
function Tx({ tx, name }: { tx: TxProof; name: string }) {
  return (
    <a className="tx" href={explorer + 'tx/' + tx.hash} target="_blank" rel="noreferrer">
      <div>
        <b>{name}</b>
        <code>
          {shrink(tx.hash)} · Ledger {tx.ledger}
        </code>
      </div>
      <ArrowUpRight />
    </a>
  );
}
function App() {
  const [live, setLive] = useState(false),
    [pos, setPos] = useState(2),
    [selected, select] = useState(1);
  const [state, update] = useState<State>(),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [verified, setVerified] = useState('');
  const [help, setHelp] = useState(false);
  const [inspect, setInspect] = useState(false);
  const phase = live ? (state?.position ?? 0) : pos;
  const run: Run | undefined = live ? state?.run : (example as Run);
  const jobs = run?.jobs ?? [];
  const job = jobs[selected];
  const outcomes = run ? [...run.first, run.resumed[2]] : [];
  const original = phase >= 2 && (selected < 2 || phase > 2) ? outcomes[selected] : undefined;
  const totals = run
    ? [[], [], run.afterStop, run.afterResume, run.afterReplay, run.afterConflict][phase]
    : [];
  const credits = totals.map((n, i) => unit((BigInt(n) - BigInt(run!.start[i])).toString()));
  const total = credits.reduce((a, b) => a + b, 0);
  const paid = credits.filter((n) => n > 0).length;
  const fees =
    outcomes.slice(0, paid).reduce((a, o) => a + BigInt(o?.proof?.fee ?? 0), 0n) +
    (phase >= 4 ? BigInt(run?.replay?.proof?.fee ?? 0) : 0n);
  const refresh = async () => {
    const r = await fetch('/state');
    if (!r.ok) throw new Error('Local runner unavailable');
    update(await r.json());
  };
  useEffect(() => {
    if (!standalone) refresh().catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!state?.working) return;
    const t = setInterval(() => refresh().catch(() => {}), 2000);
    return () => clearInterval(t);
  }, [state?.working]);
  async function command(action: string) {
    setBusy(action);
    setVerified('');
    setError('');
    try {
      const response = await fetch('/' + action, {
        method: 'POST',
        headers: { 'X-Session': state!.session },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (action === 'verify-saved')
        setVerified(
          'Saved evidence matches · Seven signed envelopes and all four payment calls checked offline. No live ledger queries.',
        );
      else if (action === 'verify' || action === 'verify-current')
        setVerified(
          (action === 'verify-current' ? 'Current run' : 'Recorded run') +
            ' · Live receipts match · ' +
            data.count +
            '/4 transactions in RPC history',
        );
      else {
        update(data);
        select(1);
      }
    } catch (e) {
      setError((e as Error).message);
      await refresh().catch(() => {});
    } finally {
      setBusy('');
    }
  }
  const waiting = !!busy || !!state?.working;
  function advance() {
    if (live) {
      command(phase === 5 ? 'reset' : verbs[phase]);
      return;
    }
    setPos(phase === 5 ? 1 : phase + 1);
    select(1);
  }
  const mode = (on: boolean) => {
    setError('');
    setVerified('');
    setInspect(false);
    setLive(on);
    select(1);
  };
  const message = live && state?.failure ? state.failure : error;
  const proof = original?.proof;
  return (
    <>
      <header>
        <div className="wrap bar">
          <div className="brand">
            <div className="logo">
              <RefreshCw />
              <Check />
            </div>
            RetryProof
          </div>
          <div className="network">
            <i />
            Stellar Testnet
          </div>
          <button className="link" onClick={() => setHelp(!help)}>
            How it works <ChevronDown />
          </button>
        </div>
      </header>
      <main className="wrap">
        {help && (
          <aside>
            <b>One receipt for each payer and payout ID</b>
            <p>
              Each payment and its receipt settle in a single Soroban call. After a restart, a
              worker checks the original ID before sending anything. A new transaction for an
              already paid job returns the receipt. Changing the amount or recipient raises a
              conflict.
            </p>
            <p>
              Use the same contract, payer and IDs. Direct transfers and new IDs bypass protection.
              Fees can still apply. This is a Testnet prototype. The interruption is staged.
            </p>
            {standalone && (
              <p>
                For a live run, download the{' '}
                <a
                  href="https://github.com/RafalW3bCraft/RetryProof"
                  target="_blank"
                  rel="noreferrer"
                >
                  source package
                </a>{' '}
                and run <code>npm ci &amp;&amp; npm run demo</code> on Node 24.12 or later.
              </p>
            )}
          </aside>
        )}
        <div className="heading">
          <div>
            <h1>{inspect ? 'Check payout receipts' : 'Payout recovery'}</h1>
            <p>
              {inspect
                ? 'Read-only · Live Stellar Testnet data'
                : live
                  ? 'Live Testnet session · Ephemeral demo accounts'
                  : 'Recorded Testnet run · ' +
                    new Date(example.setup.at).toUTCString().slice(5, 16) +
                    ' · Read-only playback'}
              {!live && (
                <>
                  {' · '}
                  <a
                    href="https://rafalw3bcraft.github.io/RetryProof/watch.html"
                    target="_blank"
                    rel="noreferrer"
                    style={{ textDecoration: 'underline', color: '#007562' }}
                  >
                    Watch narrated demo
                  </a>
                </>
              )}
            </p>
          </div>
          <div className="modes">
            <button
              disabled={waiting}
              className={!live && !inspect ? 'active' : ''}
              onClick={() => mode(false)}
            >
              <Play />
              Recorded run
            </button>
            <button
              disabled={waiting}
              className={inspect ? 'active' : ''}
              onClick={() => {
                mode(false);
                setInspect(true);
              }}
            >
              <ShieldCheck />
              Check CSV
            </button>
            {standalone ? (
              <button onClick={() => setHelp(!help)}>
                <FileText />
                Run locally
              </button>
            ) : (
              <button
                disabled={waiting || !state}
                className={live ? 'active' : ''}
                onClick={() => mode(true)}
              >
                <RefreshCw />
                Live run
              </button>
            )}
          </div>
        </div>
        {inspect ? (
          <ReceiptCheck download={download} />
        ) : (
          <>
            {message && (
              <div role="alert">
                <WifiOff />
                {message}
                {live && state?.failure && (
                  <button onClick={() => command('reset')}>Discard session</button>
                )}
              </div>
            )}
            <section className="panel dark">
              <div className="track">
                {steps.map((s, i) => (
                  <button
                    key={s}
                    disabled={live || waiting}
                    onClick={() => {
                      setPos(i + 1);
                      select(1);
                    }}
                    className={phase === i + 1 ? 'now' : phase > i + 1 ? 'done' : ''}
                  >
                    <span>{phase > i + 1 ? <Check /> : i + 1}</span>
                    {s}
                  </button>
                ))}
              </div>
              <div className="hero">
                <div className={'signal ' + (phase === 2 ? 'amber' : '')}>
                  {phase === 2 ? <Unplug /> : phase < 2 ? <FileText /> : <ShieldCheck />}
                </div>
                <div>
                  <h2>{titles[phase]}</h2>
                  <p role="status">
                    {waiting && live
                      ? [
                          'Funding a temporary Testnet payer and creating three accounts…',
                          'Sending #41 and #42, then stopping worker A…',
                          'Worker B is checking receipts and sending the remaining payment…',
                          'Submitting a fresh transaction and checking all three balances…',
                          'Simulating an amount change and a recipient change…',
                        ][phase] || 'Checking Testnet…'
                      : notes[phase]}
                  </p>
                </div>
                <button
                  className="primary"
                  disabled={waiting || !!(live && state?.failure)}
                  onClick={advance}
                >
                  {waiting ? (
                    <>
                      <LoaderCircle className="spin" />
                      Working…
                    </>
                  ) : phase === 5 ? (
                    <>
                      <RotateCcw />
                      {live ? 'New session' : 'Restart playback'}
                    </>
                  ) : (
                    <>
                      {labels[phase]}
                      <ArrowRight />
                    </>
                  )}
                </button>
              </div>
            </section>
            <div className="stats">
              <div>
                <small>Recipient credits</small>
                <strong>
                  {fmt(total)} <em>/ 60 XLM</em>
                </strong>
                <div className="progress">
                  <i style={{ width: (total / 60) * 100 + '%' }} />
                </div>
              </div>
              <div>
                <small>Transfers settled</small>
                <strong>
                  {paid} <em>/ 3</em>
                </strong>
                <p>
                  {phase === 2
                    ? 'One reply missing'
                    : phase >= 3
                      ? 'All jobs credited'
                      : 'Waiting for worker A'}
                </p>
              </div>
              <div>
                <small>Duplicate credits</small>
                <strong className="green">
                  {fmt(credits.reduce((n, v, i) => n + Math.max(v - unit(jobs[i].amount), 0), 0))}{' '}
                  <em>XLM</em>
                </strong>
                <p>{phase >= 4 ? 'Replay checked' : 'Across this batch'}</p>
              </div>
              <div>
                <small>Payout fees</small>
                <strong>
                  {fmt(unit(String(fees)))} <em>XLM</em>
                </strong>
                <p>Excludes setup</p>
              </div>
            </div>
            <div className="columns">
              <div className="panel batch">
                <div className="title">
                  <h3>Contributor payouts</h3>
                  <button
                    className="link"
                    disabled={!run}
                    onClick={() =>
                      download(
                        [
                          'payout_id,recipient,amount_xlm',
                          ...jobs.map((j) => [j.id, j.recipient, unit(j.amount)].join(',')),
                        ].join('\n') + '\n',
                        'jobs.csv',
                      )
                    }
                  >
                    <Download />
                    CSV
                  </button>
                </div>
                <div className="table">
                  <div className="line head">
                    <small>Job / recipient</small>
                    <small>Owed</small>
                    <small>Worker status</small>
                    <small>Credited</small>
                  </div>
                  {jobs.map((j, i) => {
                    const status =
                      phase < 2
                        ? 'Queued'
                        : phase === 2
                          ? ['Confirmed', 'Unknown', 'Queued'][i]
                          : i < 2
                            ? 'Recovered'
                            : 'Confirmed';
                    return (
                      <button
                        key={j.id}
                        className={'line row ' + (selected === i ? 'chosen' : '')}
                        onClick={() => select(i)}
                        aria-pressed={selected === i}
                      >
                        <div className="job">
                          <b>#{41 + i}</b>
                          <code>{shrink(j.recipient)}</code>
                        </div>
                        <b>
                          {unit(j.amount)} <em>XLM</em>
                        </b>
                        <span className={'badge ' + status}>
                          {status === 'Unknown' ? (
                            <TriangleAlert />
                          ) : status === 'Queued' ? (
                            <Pause />
                          ) : (
                            <CircleCheck />
                          )}
                          {status}
                        </span>
                        <b>
                          {credits[i] ?? 0} <em>XLM</em>
                        </b>
                      </button>
                    );
                  })}
                  {!run && (
                    <p className="empty">Start a live run to generate the three payout IDs.</p>
                  )}
                </div>
                <p className="hint">
                  {phase === 2
                    ? 'The demo recorded #42 settling. Worker A stopped before passing along its confirmation.'
                    : 'Select a job to inspect its receipt and transaction evidence.'}
                </p>
              </div>
              <div className="panel details">
                <div className="title">
                  <h3>Receipt {job ? '#' + (41 + selected) : ''}</h3>
                  <FileText />
                </div>
                {job ? (
                  <>
                    <Code name="Payout ID" value={job.id} />
                    <Code name="Recipient" value={job.recipient} />
                    {proof ? (
                      <Tx tx={proof} name="Original transfer" />
                    ) : (
                      <p className="hint">No settlement yet</p>
                    )}
                    {phase >= 4 && selected === 1 && run?.replay?.proof && (
                      <Tx tx={run.replay.proof} name="Replay · 0 XLM moved" />
                    )}
                    {phase === 5 && selected === 1 && (
                      <p className="conflict">
                        Amount and recipient changes rejected in simulation.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="empty">No job selected</p>
                )}
              </div>
            </div>
            <div className="footer">
              <a
                href="https://github.com/RafalW3bCraft/RetryProof#how-to-run"
                target="_blank"
                rel="noreferrer"
              >
                Source &amp; setup <ArrowUpRight />
              </a>
              <a
                href={
                  explorer + 'contract/' + (run?.contract ?? state?.contract ?? deployment.contract)
                }
                target="_blank"
                rel="noreferrer"
              >
                Contract {shrink(run?.contract ?? state?.contract ?? deployment.contract)}
                <ArrowUpRight />
              </a>
              {run && (
                <a href={explorer + 'account/' + run.payer} target="_blank" rel="noreferrer">
                  Payer {shrink(run.payer)}
                  <ArrowUpRight />
                </a>
              )}
              {!standalone && !live && (
                <button
                  className="link"
                  disabled={!state || waiting}
                  onClick={() => command('verify-saved')}
                >
                  <FileText />
                  {busy === 'verify-saved' ? 'Checking…' : 'Check saved evidence'}
                </button>
              )}
              {!standalone && (!live || (phase === 5 && !state?.failure)) && (
                <button
                  className="link"
                  disabled={!state || waiting}
                  onClick={() => command(live ? 'verify-current' : 'verify')}
                >
                  <ShieldCheck />
                  {busy === 'verify' || busy === 'verify-current'
                    ? 'Verifying…'
                    : live
                      ? 'Verify this run'
                      : 'Verify on Testnet'}
                </button>
              )}
              <button
                className="link"
                disabled={!run}
                onClick={() => download(JSON.stringify(run, null, 2), 'retryproof-run.json')}
              >
                <Download />
                Evidence JSON
              </button>
            </div>
            {verified && (
              <div className="verify" role="status">
                {verified}
              </div>
            )}
          </>
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
