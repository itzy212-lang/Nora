// src/utils/bankReconcile.js
//
// Matches money received on a bank statement to the invoices still unpaid. Pure functions, no bank-specific code:
// the statement is any CSV/Excel with a date, an amount (money in positive), and a reference and/or description column.
// Nothing here marks anything paid. It only suggests; the person ticks what is right.

const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'ltd', 'limited', 'llp', 'plc', 'the', 'and', 'of', 'bank', 'transfer', 'payment', 'faster', 'inv', 'invoice', 'party', 'wall', 'ref']);
const words = s => norm(s).split(' ').filter(w => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w));

export function parseMoney(v) {
  if (typeof v === 'number') return Math.round(v * 100);
  const t = String(v ?? '').replace(/[£,\s]/g, '').replace(/^\((.*)\)$/, '-$1');
  if (!/^[-+]?\d*\.?\d+$/.test(t)) return null;
  return Math.round(parseFloat(t) * 100);
}

export function parseDate(v) {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  const t = String(v ?? '').trim();
  let m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** rows = array of arrays (first non-empty row with a date and an amount heading is the header). Returns money-in lines only. */
export function parseStatementRows(rows) {
  const hi = rows.findIndex(r => r.some(c => /date/i.test(String(c))) && r.some(c => /amount|credit|paid in|money in/i.test(String(c))));
  if (hi < 0) throw new Error('Could not find the Date and Amount columns in that file.');
  const head = rows[hi].map(c => String(c ?? '').toLowerCase());
  const col = re => head.findIndex(h => re.test(h));
  const iDate = col(/date/), iAmt = col(/^amount|amount/), iIn = col(/credit|paid in|money in/);
  const iRef = col(/reference/), iDesc = col(/description|details|payee|name|narrative/);
  const out = [];
  for (const r of rows.slice(hi + 1)) {
    const date = parseDate(r[iDate]);
    const pence = iIn >= 0 && iAmt < 0 ? parseMoney(r[iIn]) : parseMoney(r[iAmt]);
    if (!date || pence == null || pence <= 0) continue; // only money coming in
    out.push({ date, pence, reference: String(r[iRef] ?? ''), description: String(r[iDesc] ?? ''), key: `${date}|${pence}|${r[iRef] ?? ''}|${r[iDesc] ?? ''}` });
  }
  return out;
}

const refNumbers = text => (String(text).match(/\d{3,6}/g) || []).map(Number);

/**
 * Suggest which unpaid invoice each credit pays.
 *   exact : invoice number in the reference and the amount matches, or amount and name match and nothing else fits
 *   check : worth a look (right number but different amount, or only the amount / only the name lines up)
 * Each invoice is suggested at most once.
 */
export function matchPayments(credits, invoices) {
  const open = invoices.filter(i => i.status === 'unpaid');
  const used = new Set();
  const scored = [];
  for (const c of credits) {
    const text = `${c.reference} ${c.description}`;
    const nums = refNumbers(text);
    const pw = words(text);
    for (const inv of open) {
      const total = Math.round((Number(inv.total) || 0) * 100);
      const byNumber = nums.includes(Number(inv.invoice_number));
      const byAmount = Math.abs(total - c.pence) <= 1;
      const iw = words(inv.bill_to_name);
      const byName = iw.length > 0 && pw.some(w => iw.some(x => x === w || (w.length > 3 && x.length > 3 && (x.startsWith(w) || w.startsWith(x)))));
      const score = (byNumber ? 4 : 0) + (byAmount ? 3 : 0) + (byName ? 2 : 0);
      if (score >= 3 && (byNumber || byAmount && byName || byAmount || byName && byNumber)) scored.push({ c, inv, score, byNumber, byAmount, byName, total });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const usedCredit = new Set();
  const matches = [];

  // One payment covering two or three invoices from the same person (e.g. £750 = £500 + £250).
  const pence = i => Math.round((Number(i.total) || 0) * 100);
  for (const c of credits) {
    if (scored.some(s => s.c === c && s.byAmount && (s.byNumber || s.byName))) continue; // a single invoice already fits
    const text = `${c.reference} ${c.description}`;
    const pw = words(text), nums = refNumbers(text);
    const pool = open.filter(i => !used.has(i.id) && pence(i) > 0 && (nums.includes(Number(i.invoice_number)) || words(i.bill_to_name).some(x => pw.some(w => x === w || (w.length > 3 && x.length > 3 && (x.startsWith(w) || w.startsWith(x))))))).slice(0, 10);
    let found = null;
    const pick = (start, chosen, sum) => {
      if (found || chosen.length > 3) return;
      if (chosen.length >= 2 && sum === c.pence) { found = [...chosen]; return; }
      for (let i = start; i < pool.length && !found; i++) pick(i + 1, [...chosen, pool[i]], sum + pence(pool[i]));
    };
    pick(0, [], 0);
    if (found) {
      for (const inv of found) { used.add(inv.id); matches.push({ credit: c, invoice: inv, confidence: 'exact', reason: `one payment covering ${found.length} invoices (${found.map(f => f.invoice_number).join(' + ')})`, diff_pence: 0, combined: true }); }
      usedCredit.add(c.key);
    }
  }
  for (const s of scored) {
    if (used.has(s.inv.id) || usedCredit.has(s.c.key)) continue;
    // amount-only with several equal-amount candidates is too weak to suggest
    if (!s.byNumber && !s.byName) {
      const rivals = scored.filter(o => o.c === s.c && o.byAmount && !used.has(o.inv.id)).length;
      if (rivals > 1) continue;
    }
    used.add(s.inv.id); usedCredit.add(s.c.key);
    const exact = (s.byNumber && s.byAmount) || (s.byAmount && s.byName);
    const why = [s.byNumber && 'invoice number in reference', s.byAmount && 'same amount', s.byName && 'name matches'].filter(Boolean).join(', ');
    matches.push({ credit: s.c, invoice: s.inv, confidence: exact ? 'exact' : 'check', reason: why, diff_pence: s.c.pence - s.total });
  }
  matches.sort((a, b) => (a.confidence === b.confidence ? b.credit.date.localeCompare(a.credit.date) : a.confidence === 'exact' ? -1 : 1));
  return { matches, unmatched: credits.filter(c => !usedCredit.has(c.key)) };
}
