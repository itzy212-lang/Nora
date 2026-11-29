// Upload a bank statement (CSV or Excel), see which unpaid invoices it shows as paid, tick the right ones, mark them paid.
// The statement is read in the browser and is not stored. Nothing is marked paid until the person confirms.
import { useMemo, useState } from 'react';
import { matchPayments, parseStatementRows } from '../../utils/bankReconcile';

const gbp = p => `${p < 0 ? '-' : ''}£${(Math.abs(p) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dmy = d => d.split('-').reverse().join('/');

function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function readFileRows(file) {
  if (/\.csv$/i.test(file.name)) return parseCsv(await file.text());
  const { default: readXlsx } = await import('read-excel-file/browser');
  const sheets = await readXlsx(file);
  return Array.isArray(sheets) && sheets[0]?.data ? sheets[0].data : sheets; // newer versions return [{ sheet, data }]
}

export default function ReconcileModal({ invoices, markPaid, onClose }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);

  const unpaid = useMemo(() => invoices.filter(i => i.status === 'unpaid'), [invoices]);

  const onFile = async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(''); setResult(null);
    try {
      const credits = parseStatementRows(await readFileRows(file));
      const r = matchPayments(credits, invoices);
      setResult({ ...r, credits: credits.length });
      setPicked(Object.fromEntries(r.matches.map(m => [m.invoice.id, m.confidence === 'exact'])));
    } catch (err) { setError(err.message || 'Could not read that file.'); }
  };

  const chosen = result ? result.matches.filter(m => picked[m.invoice.id]) : [];
  const confirm = async () => {
    setBusy(true);
    let n = 0;
    for (const m of chosen) { try { await markPaid(m.invoice.id, m.credit.date); n++; } catch { /* keep going; shown as not done */ } }
    setDone(n); setBusy(false); setResult(r => ({ ...r, matches: r.matches.filter(m => !picked[m.invoice.id]) })); setPicked({});
  };

  const box = { background: 'var(--bg2, #f8fafc)', border: '1px solid var(--border, #e5e7eb)', borderRadius: 10, padding: '10px 12px', marginBottom: 8 };
  const btn = on => ({ background: on ? '#2563eb' : '#9ca3af', color: '#fff', border: 0, borderRadius: 99, padding: '9px 18px', fontWeight: 600, cursor: on ? 'pointer' : 'default' });

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'var(--bg, #fff)', color: 'var(--text, #111)', borderRadius: 16, width: 'min(680px, 100%)', maxHeight: '90vh', overflow: 'auto', padding: 22 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <h2 style={{ margin: 0, fontSize: 20 }}>Reconcile bank statement</h2>
          <button onClick={onClose} style={{ background: 'none', border: 0, fontSize: 22, cursor: 'pointer', color: 'inherit' }}>×</button>
        </div>
        <p style={{ margin: '0 0 14px', fontSize: 13.5, color: 'var(--text2, #6b7280)' }}>
          Upload a CSV or Excel download from your bank. Nora compares the money that came in with your {unpaid.length} unpaid invoice{unpaid.length === 1 ? '' : 's'}. Nothing is marked paid until you confirm, and the statement is not saved.
        </p>
        <input type="file" accept=".csv,.xlsx" onChange={onFile} />
        {error && <p style={{ color: '#dc2626' }}>{error}</p>}
        {done > 0 && <p style={{ color: '#16a34a', fontWeight: 600 }}>{done} invoice{done === 1 ? '' : 's'} marked paid.</p>}

        {result && (
          <div style={{ marginTop: 16 }}>
            <div style={{ fontSize: 13, color: 'var(--text2, #6b7280)', marginBottom: 8 }}>{result.credits} payments in on the statement. {result.matches.length} look like they pay an unpaid invoice.</div>
            {result.matches.length === 0 && <div style={box}>Nothing new to mark as paid.</div>}
            {result.matches.map(m => (
              <label key={m.invoice.id} style={{ ...box, display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', borderColor: m.confidence === 'exact' ? '#86efac' : '#fcd34d' }}>
                <input type="checkbox" checked={!!picked[m.invoice.id]} onChange={e => setPicked(p => ({ ...p, [m.invoice.id]: e.target.checked }))} style={{ marginTop: 4 }} />
                <span style={{ flex: 1, fontSize: 13.5 }}>
                  <b>Invoice {m.invoice.invoice_number}</b> · {m.invoice.bill_to_name || 'Unknown'} · {gbp(Math.round((m.invoice.total || 0) * 100))}<br />
                  <span style={{ color: 'var(--text2, #6b7280)' }}>Paid {dmy(m.credit.date)}: {gbp(m.credit.pence)} from “{m.credit.description || m.credit.reference}” ({m.reason})</span>
                  {m.diff_pence !== 0 && <><br /><b style={{ color: '#b45309' }}>{m.diff_pence < 0 ? `Short by ${gbp(-m.diff_pence)}` : `Over by ${gbp(m.diff_pence)}`}. Check before ticking.</b></>}
                </span>
                <span style={{ fontSize: 12, fontWeight: 700, color: m.confidence === 'exact' ? '#16a34a' : '#b45309' }}>{m.confidence === 'exact' ? 'Match' : 'Check'}</span>
              </label>
            ))}
            {result.unmatched.length > 0 && (
              <details style={{ marginTop: 10, fontSize: 13 }}>
                <summary style={{ cursor: 'pointer', color: 'var(--text2, #6b7280)' }}>{result.unmatched.length} payments in that matched no invoice</summary>
                {result.unmatched.map(c => <div key={c.key} style={{ padding: '4px 0' }}>{dmy(c.date)} · {gbp(c.pence)} · {c.description || c.reference}</div>)}
              </details>
            )}
            {result.matches.length > 0 && (
              <div style={{ marginTop: 14, textAlign: 'right' }}>
                <button style={btn(chosen.length > 0 && !busy)} disabled={!chosen.length || busy} onClick={confirm}>
                  {busy ? 'Marking…' : `Mark ${chosen.length} as paid`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
