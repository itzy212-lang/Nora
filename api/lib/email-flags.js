// Rules that decide whether an incoming email needs attention, with no AI call.
//
// 20 Dec 2026: replaces the "silent read", which used to ask a model whether a thread held something aimed at the user.
// Since 7 July it had been running the full brain pipeline and never produced a flag. These rules look only at the NEWEST
// message (not the quoted history below it) and at what has happened in the thread, and give back an urgency using the
// same levels as before: same-day, urgent, 2-day, 3-day. Nothing here names a person, firm or address, so it works the
// same for every user and for Outlook and Gmail alike.

const LEVELS = ['same-day', 'urgent', '2-day', '3-day'];
export const URGENCY_DAYS = { 'same-day': 0, urgent: 1, '2-day': 2, '3-day': 3 };

// Rules are matched against the body of the newest message only. A subject such as "Follow-up on 5 Kingsley Road" is a
// title, not a chaser, so subjects are used only to ignore automatic mail.
const RULES = [
  { level: 'same-day', why: 'legal or formal wording', re: /\bwithout prejudice\b|\bfinal (demand|notice|warning)\b|\b(legal|court) (action|proceedings)\b|\bcounty court\b|\binjunction\b|\bpre-action\b|\bletter before action\b|\bformal complaint\b|\bhold(ing)? you (liable|responsible)\b|\byour failure to\b|\bbreach of\b/i },
  { level: 'urgent', why: 'urgent request or short deadline', re: /\burgent(ly)?\b|\bimmediate(ly)?\b|\bwithin (24|48) hours\b|\bby (close of (play|business)|cob|eod|end of (the )?day|tomorrow)\b|\btime[- ]sensitive\b|\bdeadline\b/i },
  { level: '2-day', why: 'chaser', re: /\b(have not|haven'?t|has not|hasn'?t) (yet )?(heard|had|received)\b|\bnot heard (anything )?(from you|back)\b|\bno (response|reply|answer) (from you|to my)\b|\bchasing\b|\bchase (this )?(up|you)\b|\bfollowing up (on|my)\b|\bfurther to my (previous|earlier|last) (email|message)\b|\bsecond (request|reminder)\b|\breminder\b|\bany update\b|\bstill waiting\b|\bawaiting (your|a) (response|reply)\b/i },
  { level: '3-day', why: 'something sent for your comments or approval', re: /\bfor your (comments?|approval|review|signature)\b|\bplease (review|comment on|approve|sign)\b|\bsubject to your (comments?|approval)\b/i },
];

const AUTOMATED_SUBJECT = /\b(automatic reply|auto[- ]?reply|out of office|undeliverable|delivery (status|failure)|mail delivery|read receipt|accepted:|declined:|tentative:)\b/i;
const AUTOMATED_SENDER = /(^|[^a-z])(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|notifications?|newsletter|bounce)([^a-z]|$)/i;

/** Plain text of an email body, with the quoted history cut off so only the newest message is judged. */
export function newestMessageText(body) {
  let t = String(body || '')
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|tr|li|h[1-6])>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/[ \t\r]+/g, ' ');
  const cut = t.search(/\n\s*(-{2,}\s*original message\s*-{2,}|from:\s.+\n\s*sent:|on .{5,120} wrote:|_{8,})/i);
  if (cut > 0) t = t.slice(0, cut);
  return t.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * @param {object} p
 * @param {string} p.subject
 * @param {string} p.body                       raw body (HTML or text)
 * @param {string} p.senderEmail
 * @param {Set<string>|string[]} p.selfAddresses  the mailbox owner's own addresses (never flagged)
 * @param {object} p.thread  { unansweredEarlier: number }  earlier messages from this sender, a day or more older, with no reply from you since
 * @returns {{level: string, reason: string, text: string}|null}
 */
export function assessEmail({ subject, body, senderEmail, selfAddresses = [], thread = {} }) {
  const sender = String(senderEmail || '').trim().toLowerCase();
  const self = new Set([...selfAddresses].map((a) => String(a).trim().toLowerCase()));
  if (!sender || self.has(sender)) return null;
  if (AUTOMATED_SUBJECT.test(subject || '') || AUTOMATED_SENDER.test(sender)) return null;

  const text = newestMessageText(body);
  const haystack = text.slice(0, 4000);
  let hit = null;
  for (const rule of RULES) {
    const m = haystack.match(rule.re);
    if (m) { hit = { level: rule.level, reason: rule.why, matched: m[0] }; break; }
  }

  // A situation counts even when no wording matches: an earlier message from the same person, at least a day old, that you
  // have not answered. (A burst of messages sent minutes apart is not a chaser.)
  const unanswered = Number(thread.unansweredEarlier || 0);
  if (unanswered >= 1) {
    const level = unanswered >= 2 ? 'urgent' : '2-day';
    if (!hit || LEVELS.indexOf(level) < LEVELS.indexOf(hit.level)) {
      hit = { level, reason: `earlier message from the same sender not answered (${unanswered})`, matched: null };
    }
  }
  if (!hit) return null;
  const quote = hit.matched ? ` ("${hit.matched.trim()}")` : '';
  return { level: hit.level, reason: hit.reason, text: `${hit.reason}${quote}` };
}
