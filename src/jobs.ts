import { StrKey } from '@stellar/stellar-sdk/base';
export type Job = { id: string; recipient: string; amount: string };
export const header = 'payout_id,recipient,amount_xlm';
export const makeId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
export function stroops(s: string) {
  if (!/^(0|[1-9]\d{0,11})(\.\d{1,7})?$/.test(s))
    throw new Error('Use a positive XLM amount with at most seven decimal places');
  const [whole, part = ''] = s.split('.');
  const n = BigInt(whole) * 10000000n + BigInt(part.padEnd(7, '0'));
  if (n <= 0n || n > 9223372036854775807n) throw new Error('Amount outside XLM range');
  return n.toString();
}
export function xlm(s: string) {
  const n = BigInt(s);
  if (n < 0n) throw new Error('Negative value');
  return (
    (n / 10000000n).toString() +
    ('.' + (n % 10000000n).toString().padStart(7, '0')).replace(/0+$/, '').replace(/\.$/, '')
  );
}
export function parseCsv(text: string, payer: string): Job[] {
  const [first, ...rows] = text.trim().split(/\r?\n/);
  if (first !== header || !rows.length || rows.length > 100)
    throw new Error('Expected header ' + header + ' and 1–100 rows');
  const ids = new Set<string>();
  return rows.map((row, i) => {
    const fields = row.split(',');
    const [id, recipient, amount] = fields;
    if (fields.length !== 3 || !/^[a-f0-9]{64}$/.test(id) || ids.has(id))
      throw new Error('Invalid or repeated payout ID at line ' + (i + 2));
    ids.add(id);
    if (!StrKey.isValidEd25519PublicKey(recipient) || recipient === payer)
      throw new Error('Invalid or self recipient at line ' + (i + 2));
    return { id, recipient, amount: stroops(amount) };
  });
}
export const csv = (jobs: Job[]) =>
  [header, ...jobs.map((j) => [j.id, j.recipient, xlm(j.amount)].join(','))].join('\n') + '\n';
