import React, { useEffect, useRef, useState } from 'react';
import {
  CircleCheck,
  Download,
  FileUp,
  LoaderCircle,
  Search,
  ShieldCheck,
  TriangleAlert,
  CircleHelp,
} from 'lucide-react';
import sample from '../evidence/run.json';
import { csv, makeId } from '../src/jobs.ts';
import { requests, reconcile } from '../src/reconcile.ts';
import './receipt.css';

type Report = Awaited<ReturnType<typeof reconcile>>;
const short = (s: string) => s.slice(0, 8) + '…' + s.slice(-6);
const mixed = () =>
  csv([
    sample.jobs[0],
    { ...sample.jobs[1], amount: '250000000' },
    { ...sample.jobs[2], id: makeId() },
  ]);
const statuses = {
  matched: { title: 'Matched', icon: CircleCheck },
  conflict: { title: 'Conflict', icon: TriangleAlert },
  unresolved: { title: 'Unresolved', icon: CircleHelp },
};
function Results({ data, save }: { data: Report; save: () => void }) {
  const [exceptions, filter] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (window.matchMedia('(max-width:950px)').matches) title.current?.focus();
  }, []);
  const matches = data.rows.filter((row) => row.status === 'matched').length;
  const conflicts = data.rows.filter((row) => row.status === 'conflict').length;
  const unresolved = data.rows.length - matches - conflicts;
  const rows = data.rows
    .map((row, i) => ({ ...row, number: i + 2 }))
    .filter((row) => !exceptions || row.status !== 'matched');
  return (
    <section className="panel checks">
      <div className="check-top">
        <h2 ref={title} tabIndex={-1}>
          Receipt report
        </h2>
        <button className="link" onClick={save}>
          <Download />
          Report JSON
        </button>
      </div>
      <p role="status">
        Testnet ledger {data.ledger} · {matches} matched · {conflicts}{' '}
        {conflicts === 1 ? 'conflict' : 'conflicts'} · {unresolved} unresolved
      </p>
      <div className="matched-total">
        <strong>{data.matchedXlm} XLM</strong> matched out of {data.requestedXlm} XLM requested
      </div>
      {matches < data.rows.length && (
        <label className="exceptions">
          <input type="checkbox" checked={exceptions} onChange={(e) => filter(e.target.checked)} />
          Show only rows to review
        </label>
      )}
      {rows.map((row) => {
        const status = statuses[row.status];
        return (
          <details key={row.id} className={'check-row status-' + row.status}>
            <summary>
              <span className="label">
                <status.icon />
                {status.title}
              </span>
              <span>
                Line {row.number} · {row.amountXlm} XLM
              </span>
              {row.status === 'conflict' ? (
                <span className="delta">
                  {row.differences.includes('amount')
                    ? 'Receipt · ' + row.receipt?.amountXlm + ' XLM'
                    : 'Recipient differs'}
                </span>
              ) : (
                <code>{short(row.id)}</code>
              )}
            </summary>
            <p>
              {row.status === 'matched'
                ? 'The receipt already covers this job. Skip it.'
                : row.status === 'conflict'
                  ? 'Check the original approval. Mismatched ' + row.differences.join(' and ') + '.'
                  : 'No live receipt returned. Check archival, the payer and the original job ID before any retry.'}
            </p>
            <dl>
              <dt>Payment ID</dt>
              <dd>{row.id}</dd>
              <dt>Requested recipient</dt>
              <dd>{row.recipient}</dd>
              {row.receipt && (
                <>
                  <dt>
                    Receipt · Ledger {row.receipt.ledger} · {row.receipt.amountXlm} XLM
                  </dt>
                  <dd>{row.receipt.recipient}</dd>
                </>
              )}
            </dl>
          </details>
        );
      })}
      <p className="check-note">
        Expand a row to compare terms. Missing data never proves that a payment is unpaid.
      </p>
    </section>
  );
}
export function ReceiptCheck({ download }: { download: (s: string, name: string) => void }) {
  const [payer, setPayer] = useState(sample.payer),
    [text, setText] = useState(mixed);
  const [report, setReport] = useState<Report>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  function clear() {
    setReport(undefined);
    setError('');
  }
  function loadExample(changed: boolean) {
    clear();
    setPayer(sample.payer);
    setText(changed ? mixed() : csv(sample.jobs));
  }
  async function file(f?: File) {
    if (!f) return;
    clear();
    setText('');
    setPayer('');
    setBusy(true);
    try {
      if (f.size > 32768) throw new Error('Use a CSV file up to 32 KB.');
      const contents = await f.text();
      if (/\bS[A-Z2-7]{55}\b/.test(contents))
        throw new Error('Remove private keys before opening this file.');
      setText(contents);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function check(e: React.FormEvent) {
    e.preventDefault();
    clear();
    setBusy(true);
    try {
      setReport(await reconcile(requests(payer.trim(), text)));
    } catch (err) {
      setError(
        'No result confirmed. ' +
          (err instanceof TypeError || (err instanceof Error && err.name === 'TimeoutError')
            ? 'Could not reach Stellar Testnet. Check your connection and try again, or use Recorded run for offline playback.'
            : err instanceof Error
              ? err.message
              : 'Check your connection and try again.'),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="receipt-grid">
      <form className="panel checks" onSubmit={check}>
        <div className="check-top">
          <h2>Payout file</h2>
          <input
            hidden
            type="file"
            ref={input}
            accept=".csv,text/csv"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              void file(f);
            }}
          />
          <button
            className="link"
            disabled={busy}
            type="button"
            onClick={() => input.current?.click()}
          >
            <FileUp />
            Open CSV
          </button>
        </div>
        <p>Use the original 64-character payout IDs. Up to 100 rows.</p>
        <label>
          Public payer address
          <input
            value={payer}
            disabled={busy}
            spellCheck={false}
            autoComplete="off"
            placeholder="G… Testnet public key"
            onChange={(e) => {
              clear();
              setPayer(e.target.value);
            }}
          />
        </label>
        <label>
          CSV contents
          <textarea
            value={text}
            disabled={busy}
            maxLength={32768}
            spellCheck={false}
            onChange={(e) => {
              clear();
              setText(e.target.value);
            }}
          />
        </label>
        <div className="check-options">
          <button className="link" disabled={busy} type="button" onClick={() => loadExample(false)}>
            Original batch
          </button>
          <button className="link" disabled={busy} type="button" onClick={() => loadExample(true)}>
            Mixed example
          </button>
          <button
            className="link"
            disabled={busy}
            type="button"
            onClick={() => {
              clear();
              setPayer('');
              setText('');
            }}
          >
            Clear
          </button>
        </div>
        <button
          className="check-submit"
          type="submit"
          disabled={busy || !text.trim() || !payer.trim()}
        >
          {busy ? <LoaderCircle className="spin" /> : <Search />}
          {busy ? 'Reading Testnet…' : 'Check receipts'}
        </button>
        {error && <div role="alert">{error}</div>}
        <p className="check-note">
          Only the public payer, payout IDs and contract keys go to Stellar RPC. The amounts and
          recipients in your CSV stay in this browser. Never enter a secret key.
        </p>
      </form>
      {report ? (
        <Results
          data={report}
          save={() => download(JSON.stringify(report, null, 2), 'retryproof-receipts.json')}
        />
      ) : (
        <section className="panel checks check-intro">
          <div className="check-top">
            <h2>{busy ? 'Checking the ledger…' : 'Try the mixed example'}</h2>
            <ShieldCheck />
          </div>
          <p>
            Compare your CSV with live receipts from the{' '}
            <a
              href={'https://stellar.expert/explorer/testnet/contract/' + sample.contract}
              target="_blank"
              rel="noreferrer"
            >
              RetryProof contract
            </a>
            . No wallet, signatures or payments.
          </p>
          <div className="legend status-matched">
            <CircleCheck />
            <div>
              <strong>Matched</strong>
              <p>The original 10 XLM job keeps its ID and terms.</p>
            </div>
          </div>
          <div className="legend status-conflict">
            <TriangleAlert />
            <div>
              <strong>Conflict</strong>
              <p>The second row asks for 25 XLM. Its receipt records 20.</p>
            </div>
          </div>
          <div className="legend status-unresolved">
            <CircleHelp />
            <div>
              <strong>Unresolved</strong>
              <p>The last row uses a new ID. A missing receipt needs investigation.</p>
            </div>
          </div>
          <p className="check-note">
            Switch to Original batch to check all three recorded payments. The report is read-only.
          </p>
        </section>
      )}
    </div>
  );
}
