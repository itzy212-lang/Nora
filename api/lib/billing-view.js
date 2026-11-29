// api/lib/billing-view.js
//
// What a customer has paid in and spent, laid out the way it will be invoiced. Pure functions over rows, so the same
// numbers can later feed the customer's own Billing page and the monthly invoice.
//
//   Top-ups  : money put in the wallet. No VAT, no receipt, not an invoice.
//   Usage    : each real (non-test) posted letter takes its price plus VAT from the wallet straight away.
//   Statement: one per month -> starting balance, top-ups, usage lines (net, VAT, gross), closing balance.
//   Subscription is billed and invoiced separately (monthly price below); nothing here mixes the two.

export const SUBSCRIPTION_PRICES_PENCE = { core: 2000, soc: 2000, assistant: 3900 };

export const monthStart = (y, m) => new Date(Date.UTC(y, m, 1));
const keyOf = d => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

const grossOf = l => (Number(l.price_net_pence) || 0) + (Number(l.vat_pence) || 0);
const describe = l => `${l.notice_id ? 'Notice, hard copy' : 'Tracked letter'}${l.sheets ? ` (${l.sheets} ${l.sheets === 1 ? 'page' : 'pages'})` : ''}`;

/** Monthly subscription price (pence, ex VAT) for the bolt-ons switched on, whether or not it is free for them today. */
export function subscriptionNetPence(addons = []) {
  return SUBSCRIPTION_PRICES_PENCE.core + addons.reduce((n, a) => n + (SUBSCRIPTION_PRICES_PENCE[a] || 0), 0);
}

/** Month-by-month statements, newest first, from the first month with any activity to the current month. */
export function buildStatements(credits = [], allLetters = [], now = new Date(), maxMonths = 12) {
  const letters = allLetters.filter(l => !l.testmode);
  const dates = [...credits.map(c => new Date(c.created_at)), ...letters.map(l => new Date(l.created_at))];
  if (!dates.length) return [];
  const first = new Date(Math.min(...dates.map(d => d.getTime())));
  const out = [];
  let y = first.getUTCFullYear(), m = first.getUTCMonth();
  while (y < now.getUTCFullYear() || (y === now.getUTCFullYear() && m <= now.getUTCMonth())) {
    const start = monthStart(y, m), end = monthStart(y, m + 1);
    const before = d => new Date(d) < start;
    const within = d => new Date(d) >= start && new Date(d) < end;
    const opening = credits.filter(c => before(c.created_at)).reduce((n, c) => n + c.amount_pence, 0) - letters.filter(l => before(l.created_at)).reduce((n, l) => n + grossOf(l), 0);
    const topups = credits.filter(c => within(c.created_at)).map(c => ({ at: c.created_at, amount_pence: c.amount_pence, note: c.note || '' }));
    const lines = letters.filter(l => within(l.created_at)).sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
      .map(l => ({ at: l.created_at, description: describe(l), net_pence: Number(l.price_net_pence) || 0, vat_pence: Number(l.vat_pence) || 0, gross_pence: grossOf(l) }));
    const sum = k => lines.reduce((n, l) => n + l[k], 0);
    const topupTotal = topups.reduce((n, t) => n + t.amount_pence, 0);
    out.push({
      month: keyOf(start), opening_pence: opening, topups, topup_total_pence: topupTotal, lines,
      net_pence: sum('net_pence'), vat_pence: sum('vat_pence'), gross_pence: sum('gross_pence'),
      closing_pence: opening + topupTotal - sum('gross_pence'),
      current: y === now.getUTCFullYear() && m === now.getUTCMonth(),
    });
    m += 1; if (m > 11) { m = 0; y += 1; }
  }
  return out.reverse().slice(0, maxMonths);
}

/** Same day of the month as `anchor`, `n` months later (31 Jan + 1 month = 28/29 Feb). UTC dates. */
export function addMonthsClamped(anchor, n) {
  const a = new Date(anchor);
  const y = a.getUTCFullYear(), m = a.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(a.getUTCDate(), last)));
}

const ymd = d => d.toISOString().slice(0, 10);

/** Monthly subscription periods that have started by `now`, counted from the day they subscribed. Billed in advance. */
export function subscriptionPeriods(subscribedAt, now = new Date(), maxPeriods = 36) {
  if (!subscribedAt) return [];
  const out = [];
  for (let i = 0; i < maxPeriods; i++) {
    const start = addMonthsClamped(subscribedAt, i);
    if (start.getTime() > now.getTime()) break;
    const end = new Date(addMonthsClamped(subscribedAt, i + 1).getTime() - 864e5);
    out.push({ period_start: ymd(start), period_end: ymd(end) });
  }
  return out;
}

export const VAT_RATE = 0.2;
export const vatOn = netPence => Math.round(netPence * VAT_RATE);
