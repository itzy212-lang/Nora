// Retrieval helpers for project chat (26 Nov 2026).
//
// Why: on 26 Nov 2026 a project chat could not find the email confirming a 3pm
// inspection. The confirming fact was in the project (an email and a memory note),
// but it sat outside every "newest N" window and the semantic search was asked
// with only the user's latest message ("Sorry, number 20, not 16"), which carries
// no meaning on its own. The user's own just-saved message also matched itself at
// 100% and took the top result slot.
//
// Everything here is MECHANICAL (string handling, plain-text matching). No
// relevance or "has the gap been answered" judgement; those stay with the model,
// per docs/nora-v2/NORA_V2_OPERATING_SYSTEM.md section 5.

const MONTHS = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

function userTurns(chatHistory) {
  return (Array.isArray(chatHistory) ? chatHistory : []).filter((m) => m && m.role === 'user' && m.content);
}

/** The search question = the user's previous (up to 2) messages + the current one, so a follow-up keeps its meaning. */
export function buildConversationSearchQuery(prompt, chatHistory, { priorUserTurns = 2, maxChars = 1500 } = {}) {
  const prior = userTurns(chatHistory)
    .map((m) => String(m.content).trim())
    .filter((t) => t && t !== String(prompt || '').trim())
    .slice(-priorUserTurns);
  return [...prior, String(prompt || '').trim()].filter(Boolean).join('\n').slice(-maxChars);
}

/** Drops chat results that are just this conversation's own messages (they match themselves and waste slots). */
export function excludeCurrentSessionChat(results, prompt, chatHistory) {
  const own = new Set(
    [String(prompt || ''), ...userTurns(chatHistory).map((m) => String(m.content))]
      .map((t) => t.trim().slice(0, 500))
      .filter(Boolean)
  );
  return (results || []).filter((r) => !(r.content_type === 'chat' && own.has(String(r.content || '').trim().slice(0, 500))));
}

function londonDate(offsetDays, now) {
  const d = new Date(now.getTime() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long' }).formatToParts(d);
  return { day: parts.find((p) => p.type === 'day').value, month: parts.find((p) => p.type === 'month').value };
}

/**
 * Literal dates and times found in the conversation's own words, as plain-text search variants.
 * "today" / "tomorrow" / "yesterday" become their real calendar dates (UK time). Dates are listed
 * before times because they are the more specific anchor.
 */
export function extractLiteralTerms(text, { maxDistinct = 4, now = new Date() } = {}) {
  const t = String(text || '');
  const dates = [];
  const times = [];
  const addTo = (arr, v) => { if (v && !arr.includes(v)) arr.push(v); };

  for (const [word, off] of [['today', 0], ['tomorrow', 1], ['yesterday', -1]]) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(t)) {
      const { day, month } = londonDate(off, now);
      addTo(dates, `${day} ${month}`);
    }
  }
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS})[a-z]*\\b`, 'gi'))) addTo(dates, `${m[1]} ${m[2]}`);
  for (const m of t.matchAll(new RegExp(`\\b(${MONTHS})[a-z]*\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'gi'))) addTo(dates, `${m[2]} ${m[1]}`);

  const timeVariants = [];
  for (const m of t.matchAll(/\b(\d{1,2})(?::(\d{2})|\.(\d{2}))?\s?(am|pm)\b/gi)) {
    const h = m[1]; const min = m[2] || m[3] || ''; const ap = m[4].toLowerCase();
    const group = (min && min !== '00')
      ? [`${h}:${min}${ap}`, `${h}.${min}${ap}`, `${h}:${min} ${ap}`]
      : [`${h}${ap}`, `${h}:00${ap}`, `${h} ${ap}`, `${h}.00${ap}`];
    if (!timeVariants.some((g) => g[0] === group[0])) timeVariants.push(group);
  }
  for (const g of timeVariants.slice(0, maxDistinct)) for (const v of g) addTo(times, v);

  return [...dates.slice(0, maxDistinct), ...times];
}

function plain(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&#39;|&rsquo;/gi, "'")
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

/**
 * Short quotations around literal matches in whole email bodies, so a fact buried
 * low in a quoted chain (which the normal 2,400-character view cuts off) is still seen.
 * Rows are expected newest first. Identical snippets are shown once.
 */
export function snippetsAroundTerms(rows, terms, { radius = 260, maxSnippets = 6 } = {}) {
  if (!terms?.length) return [];
  const lowerTerms = terms.map((t) => t.toLowerCase());
  const seen = new Set();
  const out = [];
  for (const row of rows || []) {
    const text = plain(row.body || row.body_preview || '');
    const lower = text.toLowerCase();
    let at = -1;
    for (const t of lowerTerms) { const i = lower.indexOf(t); if (i !== -1) { at = i; break; } } // terms are ordered most specific first
    if (at === -1) continue;
    const start = Math.max(0, at - radius);
    const quote = text.slice(start, Math.min(text.length, at + radius)).replace(/\s+/g, ' ').trim();
    const key = quote.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 160);
    if (seen.has(key)) continue;
    seen.add(key);
    const who = row.sender_name || row.sender_email || '';
    out.push({
      id: `kw_${row.id}`,
      date: row.received_at || row.sent_at || null,
      author: who || null,
      evidential_status: 'literal_match_in_project_email',
      content: `[Email: ${row.subject || '(no subject)'} | ${row.direction || ''}${who ? ' | ' + who : ''}] ...${quote}...`,
    });
    if (out.length >= maxSnippets) break;
  }
  return out;
}


// ── "The email I sent on the third" (30 Nov 2026) ─────────────────────────
// A person points at an email by the day it was sent, in words that never appear in the email itself
// ("on the third", "on the 3rd"). The newest-N window and the semantic search both miss it on a busy
// project, so the day is turned into a real calendar date and that day's emails are loaded. Mechanical:
// string handling and a date range, no judgement about relevance.
const ORDINAL_WORDS = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17,
  eighteenth: 18, nineteenth: 19, twentieth: 20, 'twenty-first': 21, 'twenty first': 21, 'twenty-second': 22,
  'twenty second': 22, 'twenty-third': 23, 'twenty third': 23, 'twenty-fourth': 24, 'twenty fourth': 24,
  'twenty-fifth': 25, 'twenty fifth': 25, 'twenty-sixth': 26, 'twenty sixth': 26, 'twenty-seventh': 27,
  'twenty seventh': 27, 'twenty-eighth': 28, 'twenty eighth': 28, 'twenty-ninth': 29, 'twenty ninth': 29,
  thirtieth: 30, 'thirty-first': 31, 'thirty first': 31,
};
// "on the third surveyor" is not a date; these words after an ordinal mean it is something else.
const NOT_A_DAY_AFTER = /^(surveyor|surveyors|party|notice|owner|owners|option|choice|time|one|person|attempt|reminder|letter|email|draft|stage|step|point|item|section|floor|storey|nomination|nominee)/i;
const MONTH_INDEX = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

function londonYmd(d) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const g = (t) => Number(p.find((x) => x.type === t).value);
  return { y: g('year'), m: g('month') - 1, d: g('day') };
}
const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const validDay = (y, m, d) => { const t = new Date(Date.UTC(y, m, d)); return t.getUTCMonth() === m && t.getUTCDate() === d; };

/** Calendar days (YYYY-MM-DD, UK) the text points at: "on the third", "on the 3rd", "3 November", "yesterday". Newest-first, max 3. */
export function extractCalendarDays(text, { now = new Date(), max = 3 } = {}) {
  const t = String(text || '');
  const today = londonYmd(now);
  const out = [];
  const add = (v) => { if (v && !out.includes(v)) out.push(v); };
  // A bare day-of-month means its most recent occurrence: this month if it has already happened, otherwise last month.
  const recent = (day) => {
    let { y, m } = today;
    if (day > today.d) { m -= 1; if (m < 0) { m = 11; y -= 1; } }
    return validDay(y, m, day) ? iso(y, m, day) : null;
  };
  const withMonth = (day, mon) => {
    let y = today.y;
    if (!validDay(y, mon, day)) return null;
    if (new Date(Date.UTC(y, mon, day)) > new Date(Date.UTC(today.y, today.m, today.d))) y -= 1;
    return iso(y, mon, day);
  };

  for (const [word, off] of [['today', 0], ['yesterday', -1]]) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(t)) { const d = londonYmd(new Date(now.getTime() + off * 86400000)); add(iso(d.y, d.m, d.d)); }
  }
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS})[a-z]*\\b`, 'gi'))) add(withMonth(Number(m[1]), MONTH_INDEX[m[2].slice(0, 3).toLowerCase()]));
  for (const m of t.matchAll(new RegExp(`\\b(${MONTHS})[a-z]*\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'gi'))) add(withMonth(Number(m[2]), MONTH_INDEX[m[1].slice(0, 3).toLowerCase()]));
  // "on the 3rd", "the 23rd" (digits with a suffix are always a day)
  for (const m of t.matchAll(/\b(?:on\s+)?the\s+(\d{1,2})(?:st|nd|rd|th)\b(?!\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/gi)) add(recent(Number(m[1])));
  // "on the third": needs "on the", and the next word must not make it something else ("the third surveyor")
  const words = Object.keys(ORDINAL_WORDS).sort((a, b) => b.length - a.length).join('|');
  for (const m of t.matchAll(new RegExp(`\\bon\\s+the\\s+(${words})\\b(?!\\s+(?:of\\s+)?${MONTHS})\\s*([a-z]*)`, 'gi'))) {
    if (NOT_A_DAY_AFTER.test(m[2] || '')) continue;
    add(recent(ORDINAL_WORDS[m[1].toLowerCase()]));
  }
  return out.filter(Boolean).slice(0, max);
}

/** The reply text of an email without the quoted chain underneath it, trimmed to a short passage. */
function ownText(row, maxChars) {
  let text = plain(row.body || row.body_preview || '');
  const cut = text.search(/\n\s*(?:From:|Sent:|On .{5,80} wrote:|-{2,}\s*Original Message|_{5,})/i);
  if (cut > 40) text = text.slice(0, cut);
  return text.replace(/\s+/g, ' ').trim().slice(0, maxChars);
}

/**
 * Items for the emails on the given days. Rows must carry sent_at / received_at; only rows whose UK calendar
 * day is one of `days` are kept. Oldest first within a day so the exchange reads in order.
 */
export function dayEmailItems(rows, days, { maxItems = 16, maxChars = 450 } = {}) {
  const want = new Set(days || []);
  const dayOf = (r) => { const v = r.sent_at || r.received_at; if (!v) return null; const d = londonYmd(new Date(v)); return iso(d.y, d.m, d.d); };
  const kept = (rows || []).filter((r) => want.has(dayOf(r)))
    .sort((a, b) => new Date(a.sent_at || a.received_at) - new Date(b.sent_at || b.received_at))
    .slice(0, maxItems);
  return kept.map((row) => {
    const who = row.sender_name || row.sender_email || '';
    const when = new Date(row.sent_at || row.received_at).toISOString().slice(0, 16).replace('T', ' ');
    return {
      id: `day_${row.id}`,
      date: row.sent_at || row.received_at,
      author: who || null,
      evidential_status: 'email_on_the_day_named',
      content: `[Email ${when} UTC | ${row.direction || ''}${who ? ' | ' + who : ''}${row.to_email ? ' | to ' + row.to_email : ''} | cc ${row.cc_emails || '-'} | ${row.subject || '(no subject)'}] ${ownText(row, maxChars)}`,
    };
  });
}
