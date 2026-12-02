// api/staff.js  (one function for the whole Nora staff area, to keep the function count down)
//
// Staff are separate from Nora users: own table (nora_staff), own sessions, own audit trail. Operations (?op=):
//   POST login          { email, code }          authenticator code -> session cookie
//   GET  setup_info     ?token=                   first-time enrolment: shows the QR secret
//   POST setup_confirm  { token, code }           proves the authenticator works, then enrolment is done
//   GET  me | POST logout
//   GET  search         ?q=                       a company name or an email; short list to verify the right one
//   GET  company        ?user_id=                 control panel numbers - never names, emails of clients, projects or documents
//   GET  dashboard      the home page: ticket counts and the latest tickets (?status=new|open|waiting|done|active)
//   GET  ticket         ?id=                      one ticket with its whole thread (including private notes)
//   POST ticket_reply   { id, body, note }        reply to the customer (sets Waiting) or leave a private note
//   POST ticket_status  { id, status }
//   GET  access_status  ?user_id=                 where a request for this customer's consent stands
//   POST access_request { user_id }               the customer sees a 6-digit code in their own Nora
//   POST access_verify  { user_id, code }         the customer told staff the code -> a time-limited window opens
//   POST access_end     { user_id }
//   GET  data           ?user_id=                 read-only account diagnostics; ONLY while a granted window is open
//   POST support_session { user_id }              ONLY while a granted window is open: a one-time link that opens the customer's real Nora
//                                                 in its own tab as them (see src/utils/supportMode.js)
//   GET  billing        ?user_id=                 subscription + invoices (paid / not paid), wallet top-ups, monthly usage statements
//   POST action         { user_id, action, ... }  plan / trial / free access / lock / wallet (api/lib/admin-actions.js)
// Every company opened and every change is written to staff_audit. Personal data is not available here at all.
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { describeAccess } from './lib/entitlements.js';
import { sealSecret, openSecretInfo } from './lib/staff-secret-vault.js';
import { extrasBalance } from './lib/extras.js';
import { applyAdminAction } from './lib/admin-actions.js';
import { buildStatements, subscriptionNetPence, subscriptionPeriods, vatOn } from './lib/billing-view.js';
import { invoicePdf } from './lib/invoice-pdf.js';
import { ACCESS_MINUTES, CODE_MINUTES, MAX_ATTEMPTS, activeGrant, effectiveStatus, newCode, sameCode } from './lib/staff-access.js';
import { throttled } from './lib/public-link-guard.js';
import { SESSION_HOURS, clearCookie, newSecret, newToken, otpauthUri, readCookie, sessionCookie, sha256, staffFromRequest, verifyTotp } from './lib/staff-auth.js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const audit = (staffId, action, targetUserId = null, detail = null) =>
  supabase.from('staff_audit').insert({ staff_id: staffId, action, target_user_id: targetUserId, detail }).then(() => {}, () => {});

async function findAuthUsers(needle) {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const users = data?.users || [];
    out.push(...users.filter(u => String(u.email || '').toLowerCase().includes(needle)));
    if (users.length < 200) break;
  }
  return out;
}

async function login(req, res) {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const code = String(req.body?.code || '').trim();
  const fail = () => res.status(401).json({ error: 'That email and code did not work' });
  if (!email || !code) return fail();
  const { data: staff } = await supabase.from('nora_staff').select('*').eq('email', email).maybeSingle();
  if (!staff || !staff.active || !staff.totp_confirmed || !staff.totp_secret) return fail();
  if (staff.locked_until && Date.parse(staff.locked_until) > Date.now()) return res.status(429).json({ error: `Too many attempts. Try again in ${LOCK_MINUTES} minutes.` });
  const opened = openSecretInfo(staff.totp_secret);
  const step = opened.secret ? verifyTotp(opened.secret, code) : null;
  if (step === null || step <= Number(staff.last_used_step || 0)) {
    const fails = (staff.failed_attempts || 0) + 1;
    await supabase.from('nora_staff').update(fails >= MAX_FAILS
      ? { failed_attempts: 0, locked_until: new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() }
      : { failed_attempts: fails }).eq('id', staff.id);
    await audit(staff.id, 'login_failed');
    return fail();
  }
  // A plaintext (or old-key) secret is re-encrypted with the current key the first time its owner signs in after this change.
  const upgrade = opened.current ? {} : { totp_secret: sealSecret(opened.secret) };
  await supabase.from('nora_staff').update({ failed_attempts: 0, locked_until: null, last_used_step: step, ...upgrade }).eq('id', staff.id);
  const token = newToken();
  await supabase.from('staff_sessions').insert({ staff_id: staff.id, token_hash: sha256(token), expires_at: new Date(Date.now() + SESSION_HOURS * 3600000).toISOString() });
  await audit(staff.id, 'login');
  res.setHeader('Set-Cookie', sessionCookie(token));
  return res.status(200).json({ ok: true, staff: { email: staff.email, name: staff.name } });
}

async function setupStaff(token) {
  if (!token) return null;
  const { data: staff } = await supabase.from('nora_staff').select('*').eq('setup_token_hash', sha256(String(token))).maybeSingle();
  if (!staff || !staff.active || !staff.setup_expires_at || Date.parse(staff.setup_expires_at) < Date.now()) return null;
  return staff;
}

async function setupInfo(req, res) {
  const staff = await setupStaff(req.query?.token);
  if (!staff) return res.status(404).json({ error: 'This set-up link has expired or was already used' });
  let secret = staff.totp_confirmed ? null : openSecretInfo(staff.totp_secret).secret;
  if (!secret) { secret = newSecret(); await supabase.from('nora_staff').update({ totp_secret: sealSecret(secret), totp_confirmed: false }).eq('id', staff.id); }
  return res.status(200).json({ email: staff.email, secret, uri: otpauthUri(staff.email, secret) });
}

async function setupConfirm(req, res) {
  const staff = await setupStaff(req.body?.token);
  if (!staff || !staff.totp_secret) return res.status(404).json({ error: 'This set-up link has expired or was already used' });
  const plain = openSecretInfo(staff.totp_secret).secret;
  const step = plain ? verifyTotp(plain, String(req.body?.code || '').trim()) : null;
  if (step === null) return res.status(400).json({ error: 'That code did not match. Check the code in your authenticator app and try again.' });
  await supabase.from('nora_staff').update({ totp_confirmed: true, last_used_step: step, setup_token_hash: null, setup_expires_at: null }).eq('id', staff.id);
  await audit(staff.id, 'enrolled');
  return res.status(200).json({ ok: true });
}

async function search(req, res, staff) {
  const q = String(req.query?.q || '').trim().toLowerCase();
  if (q.length < 2) return res.status(200).json({ results: [] });
  const ids = new Map(); // user_id -> { email, company }
  if (UUID.test(q)) { const { data } = await supabase.auth.admin.getUserById(q); if (data?.user) ids.set(q, { email: data.user.email, company: '' }); }
  for (const u of await findAuthUsers(q)) ids.set(u.id, { email: u.email, company: '' });
  const safe = q.replace(/[%_,()]/g, ' ');
  const { data: firms } = await supabase.from('firm_settings').select('user_id, firm_name').ilike('firm_name', `%${safe}%`).limit(20);
  for (const f of firms || []) if (f.user_id && !ids.has(f.user_id)) { const { data } = await supabase.auth.admin.getUserById(f.user_id); ids.set(f.user_id, { email: data?.user?.email || '', company: f.firm_name }); }
  const list = [...ids.keys()].slice(0, 20);
  const [{ data: firmRows }, { data: plans }] = await Promise.all([
    supabase.from('firm_settings').select('user_id, firm_name').in('user_id', list),
    supabase.from('user_plans').select('*').in('user_id', list),
  ]);
  const firmBy = new Map((firmRows || []).map(f => [f.user_id, f.firm_name]));
  const planBy = new Map((plans || []).map(p => [p.user_id, p]));
  const results = list.map(id => ({ user_id: id, email: ids.get(id).email, company: firmBy.get(id) || ids.get(id).company || '', plan: describeAccess(planBy.get(id) || null).label }));
  await audit(staff.id, 'search', null, { q_length: q.length, results: results.length });
  return res.status(200).json({ results });
}

async function company(req, res, staff) {
  const userId = String(req.query?.user_id || '');
  if (!UUID.test(userId)) return res.status(400).json({ error: 'No company given' });
  const { data: au } = await supabase.auth.admin.getUserById(userId);
  if (!au?.user) return res.status(404).json({ error: 'Not found' });
  const [plan, firm, wallet, asked, topup, projects, letters, recent, theirTickets] = await Promise.all([
    supabase.from('user_plans').select('*').eq('user_id', userId).maybeSingle(),
    supabase.from('firm_settings').select('firm_name').eq('user_id', userId).maybeSingle(),
    extrasBalance(supabase, userId),
    supabase.from('upgrade_requests').select('addon').eq('user_id', userId).is('handled_at', null),
    supabase.from('wallet_topup_requests').select('amount_pence').eq('user_id', userId).is('handled_at', null).maybeSingle(),
    supabase.from('projects').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabase.from('posted_letters').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('testmode', false),
    supabase.from('staff_audit').select('created_at, action, detail, staff_id').eq('target_user_id', userId).order('created_at', { ascending: false }).limit(8),
    supabase.from('tickets').select('id, subject, status, last_message_at').eq('user_id', userId).order('last_message_at', { ascending: false }).limit(20),
  ]);
  const row = plan.data || null;
  await audit(staff.id, 'open_company', userId);
  return res.status(200).json({
    user_id: userId, email: au.user.email, company: firm.data?.firm_name || '',
    created_at: au.user.created_at, last_sign_in_at: au.user.last_sign_in_at,
    access: describeAccess(row), status: row?.status || null, addons: row?.addons || [],
    complimentary_addons: row?.complimentary_addons ?? null, complimentary_until: row?.complimentary_until || null, complimentary_note: row?.complimentary_note || '',
    trial_ends_at: row?.trial_ends_at || null, locked_reason: row?.locked_reason || '',
    wallet: { balance_pence: wallet.balance_pence, spent_pence: wallet.spent_pence, added_pence: wallet.added_pence, asked_pence: topup.data?.amount_pence ?? null },
    upgrade_requests: (asked.data || []).map(r => r.addon),
    tickets: theirTickets.data || [],
    counts: { projects: projects.count ?? 0, letters_posted: letters.count ?? 0 },
    recent_staff_activity: (recent.data || []).map(r => ({ at: r.created_at, action: r.action, detail: r.detail })),
  });
}

const STATUSES = ['new', 'open', 'waiting', 'done'];

async function withCompanies(tickets) {
  const ids = [...new Set(tickets.map(t => t.user_id))];
  const { data: firms } = ids.length ? await supabase.from('firm_settings').select('user_id, firm_name').in('user_id', ids) : { data: [] };
  const by = new Map((firms || []).map(f => [f.user_id, f.firm_name]));
  return tickets.map(t => ({ ...t, company: by.get(t.user_id) || '' }));
}

async function dashboard(req, res) {
  const filter = String(req.query?.status || 'active');
  const counts = {};
  await Promise.all(STATUSES.map(async s => { const { count } = await supabase.from('tickets').select('id', { count: 'exact', head: true }).eq('status', s); counts[s] = count || 0; }));
  let q = supabase.from('tickets').select('id, user_id, user_email, subject, status, created_at, last_message_at, last_from').order('last_message_at', { ascending: false }).limit(50);
  q = filter === 'active' ? q.in('status', ['new', 'open', 'waiting']) : STATUSES.includes(filter) ? q.eq('status', filter) : q;
  const { data } = await q;
  return res.status(200).json({ counts, tickets: await withCompanies(data || []) });
}

async function ticketDetail(req, res, staff) {
  const id = String(req.query?.id || '');
  if (!UUID.test(id)) return res.status(400).json({ error: 'No ticket given' });
  const { data: t } = await supabase.from('tickets').select('*').eq('id', id).maybeSingle();
  if (!t) return res.status(404).json({ error: 'Ticket not found' });
  const { data: msgs } = await supabase.from('ticket_messages').select('id, created_at, author, body').eq('ticket_id', id).order('created_at');
  const [withCompany] = await withCompanies([t]);
  await audit(staff.id, 'open_ticket', t.user_id, { ticket_id: id });
  return res.status(200).json({ ticket: withCompany, messages: msgs || [] });
}

async function ticketReply(req, res, staff) {
  const id = String(req.body?.id || '');
  const body = String(req.body?.body || '').replace(/\u0000/g, '').trim().slice(0, 5000);
  if (!UUID.test(id) || !body) return res.status(400).json({ error: 'Please write a message' });
  const { data: t } = await supabase.from('tickets').select('id, user_id').eq('id', id).maybeSingle();
  if (!t) return res.status(404).json({ error: 'Ticket not found' });
  const note = !!req.body?.note;
  await supabase.from('ticket_messages').insert({ ticket_id: id, author: note ? 'note' : 'staff', staff_id: staff.id, body });
  const now = new Date().toISOString();
  if (!note) await supabase.from('tickets').update({ status: 'waiting', last_from: 'staff', last_message_at: now, updated_at: now, closed_at: null }).eq('id', id);
  await audit(staff.id, note ? 'ticket_note' : 'ticket_reply', t.user_id, { ticket_id: id });
  return res.status(200).json({ ok: true });
}

async function ticketStatus(req, res, staff) {
  const id = String(req.body?.id || '');
  const status = String(req.body?.status || '');
  if (!UUID.test(id) || !STATUSES.includes(status)) return res.status(400).json({ error: 'Unknown status' });
  const { data: t } = await supabase.from('tickets').select('user_id').eq('id', id).maybeSingle();
  if (!t) return res.status(404).json({ error: 'Ticket not found' });
  const now = new Date().toISOString();
  await supabase.from('tickets').update({ status, updated_at: now, closed_at: status === 'done' ? now : null }).eq('id', id);
  await audit(staff.id, `ticket_status:${status}`, t.user_id, { ticket_id: id });
  return res.status(200).json({ ok: true });
}

async function billing(req, res, staff) {
  const userId = String(req.query?.user_id || '');
  if (!UUID.test(userId)) return res.status(400).json({ error: 'No company given' });
  const [plan, credits, letters, invoices] = await Promise.all([
    supabase.from('user_plans').select('*').eq('user_id', userId).maybeSingle(),
    supabase.from('extras_credits').select('created_at, amount_pence, note').eq('user_id', userId).order('created_at'),
    supabase.from('posted_letters').select('created_at, price_net_pence, vat_pence, testmode, sheets, notice_id').eq('user_id', userId).order('created_at'),
    supabase.from('nora_invoices').select('id, kind, number, period_start, period_end, net_pence, vat_pence, gross_pence, status, issued_at, paid_at, emailed_at').eq('user_id', userId).order('issued_at', { ascending: false }).limit(24),
  ]);
  const access = describeAccess(plan.data || null);
  const net = subscriptionNetPence(plan.data?.addons || []);
  const wallet = await extrasBalance(supabase, userId);
  await audit(staff.id, 'view_billing', userId);
  return res.status(200).json({
    subscription: { subscribed_at: plan.data?.subscribed_at || null, monthly_net_pence: net, monthly_vat_pence: Math.round(net * 0.2), plan: access.label, note: access.note || '', not_charged_now: ['trial', 'complimentary'].includes(access.reason) || plan.data?.status === 'trial', invoices: invoices.data || [] },
    wallet: { balance_pence: wallet.balance_pence, topups: [...(credits.data || [])].reverse().slice(0, 20) },
    statements: buildStatements(credits.data || [], letters.data || []),
  });
}

// ---- Subscription invoices: start date, create, mark paid, download, email -------------------------------------------
const planName = addons => describeAccess({ status: 'active', addons }).label;

async function subscriptionStart(req, res, staff) {
  const { user_id: userId, date } = req.body || {};
  if (!UUID.test(String(userId || ''))) return res.status(400).json({ error: 'No company given' });
  const d = date ? new Date(`${date}T09:00:00Z`) : null;
  if (date && Number.isNaN(d.getTime())) return res.status(400).json({ error: 'That date does not look right' });
  const { error } = await supabase.from('user_plans').update({ subscribed_at: d ? d.toISOString() : null }).eq('user_id', userId);
  if (error) return res.status(500).json({ error: 'Could not save' });
  await audit(staff.id, 'subscription_start', userId, { date: date || null });
  return res.status(200).json({ ok: true });
}

// Creates any monthly invoice that has come due since the subscription start date. Safe to press twice (one per period).
async function invoiceGenerate(req, res, staff) {
  const userId = String(req.body?.user_id || '');
  if (!UUID.test(userId)) return res.status(400).json({ error: 'No company given' });
  const { data: plan } = await supabase.from('user_plans').select('*').eq('user_id', userId).maybeSingle();
  if (!plan?.subscribed_at) return res.status(400).json({ error: 'Set the date their subscription starts first' });
  const periods = subscriptionPeriods(plan.subscribed_at);
  if (!periods.length) return res.status(400).json({ error: 'Their subscription has not started yet' });
  const net = subscriptionNetPence(plan.addons || []);
  const rows = periods.map(p => ({ user_id: userId, kind: 'subscription', ...p, net_pence: net, vat_pence: vatOn(net), gross_pence: net + vatOn(net), status: 'unpaid', issued_at: `${p.period_start}T09:00:00Z` }));
  const { data, error } = await supabase.from('nora_invoices').upsert(rows, { onConflict: 'user_id,kind,period_start', ignoreDuplicates: true }).select('id');
  if (error) { console.error('[staff] invoice_generate', error.message); return res.status(500).json({ error: 'Could not create invoices' }); }
  await audit(staff.id, 'invoice_generate', userId, { created: (data || []).length });
  return res.status(200).json({ ok: true, created: (data || []).length });
}

async function invoiceMark(req, res, staff) {
  const { id, status } = req.body || {};
  if (!UUID.test(String(id || '')) || !['paid', 'unpaid', 'void'].includes(status)) return res.status(400).json({ error: 'Not understood' });
  const { data, error } = await supabase.from('nora_invoices').update({ status, paid_at: status === 'paid' ? new Date().toISOString() : null }).eq('id', id).select('user_id').maybeSingle();
  if (error || !data) return res.status(404).json({ error: 'Invoice not found' });
  await audit(staff.id, `invoice_${status}`, data.user_id, { id });
  return res.status(200).json({ ok: true });
}

async function loadInvoicePack(id) {
  const { data: invoice } = await supabase.from('nora_invoices').select('*').eq('id', id).maybeSingle();
  if (!invoice) return null;
  const [{ data: au }, { data: plan }, { data: profile }] = await Promise.all([
    supabase.auth.admin.getUserById(invoice.user_id),
    supabase.from('user_plans').select('addons').eq('user_id', invoice.user_id).maybeSingle(),
    supabase.from('firm_settings').select('firm_name').eq('user_id', invoice.user_id).maybeSingle(),
  ]);
  const customer = { email: au?.user?.email || '', company: profile?.firm_name || au?.user?.user_metadata?.company || '' };
  const fmt = d => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const description = `Nora subscription, ${planName(plan?.addons || [])}${invoice.period_start ? ` (${fmt(invoice.period_start)} to ${fmt(invoice.period_end)})` : ''}`;
  return { invoice, customer, pdf: await invoicePdf({ invoice, customer, description }) };
}

async function invoiceDownload(req, res, staff) {
  const id = String(req.query?.id || '');
  if (!UUID.test(id)) return res.status(400).json({ error: 'Not understood' });
  const pack = await loadInvoicePack(id);
  if (!pack) return res.status(404).json({ error: 'Invoice not found' });
  await audit(staff.id, 'invoice_download', pack.invoice.user_id, { id });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${pack.invoice.number}.pdf"`);
  return res.status(200).send(pack.pdf);
}

// Emails the invoice to the customer. Needs an email sender (Resend): RESEND_API_KEY and BILLING_FROM on Vercel.
async function invoiceEmail(req, res, staff) {
  const id = String(req.body?.id || '');
  if (!UUID.test(id)) return res.status(400).json({ error: 'Not understood' });
  if (!process.env.RESEND_API_KEY || !process.env.BILLING_FROM) return res.status(503).json({ error: 'Email sending is not set up yet. Download the invoice for now.' });
  const pack = await loadInvoicePack(id);
  if (!pack) return res.status(404).json({ error: 'Invoice not found' });
  if (!pack.customer.email) return res.status(400).json({ error: 'No email address for this customer' });
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: process.env.BILLING_FROM, to: [pack.customer.email], subject: `Invoice ${pack.invoice.number} from Nora`,
      text: `Hello,\n\nPlease find attached invoice ${pack.invoice.number}.\n\nThank you,\nNora`,
      attachments: [{ filename: `${pack.invoice.number}.pdf`, content: pack.pdf.toString('base64') }],
    }),
  });
  if (!r.ok) { console.error('[staff] invoice_email', r.status); return res.status(502).json({ error: 'The email did not send' }); }
  await supabase.from('nora_invoices').update({ emailed_at: new Date().toISOString() }).eq('id', id);
  await audit(staff.id, 'invoice_email', pack.invoice.user_id, { id });
  return res.status(200).json({ ok: true });
}

async function latestRequest(staffId, userId) {
  const { data } = await supabase.from('staff_access_requests').select('*').eq('staff_id', staffId).eq('user_id', userId).order('created_at', { ascending: false }).limit(1).maybeSingle();
  return data || null;
}
const accessView = r => r ? ({ state: effectiveStatus(r), code_expires_at: r.code_expires_at, access_expires_at: r.access_expires_at }) : { state: 'none' };

async function accessStatus(req, res, staff) {
  const userId = String(req.query?.user_id || '');
  if (!UUID.test(userId)) return res.status(400).json({ error: 'No company given' });
  return res.status(200).json(accessView(await latestRequest(staff.id, userId)));
}

async function accessRequest(req, res, staff) {
  const userId = String(req.body?.user_id || '');
  if (!UUID.test(userId)) return res.status(400).json({ error: 'No company given' });
  const { count } = await supabase.from('staff_access_requests').select('id', { count: 'exact', head: true }).eq('staff_id', staff.id).eq('user_id', userId).gte('created_at', new Date(Date.now() - 3600000).toISOString());
  if ((count || 0) >= 5) return res.status(429).json({ error: 'Too many requests for this company in the last hour' });
  await supabase.from('staff_access_requests').update({ status: 'expired' }).eq('staff_id', staff.id).eq('user_id', userId).eq('status', 'pending');
  const { data } = await supabase.from('staff_access_requests').insert({ staff_id: staff.id, user_id: userId, code: newCode(), code_expires_at: new Date(Date.now() + CODE_MINUTES * 60000).toISOString() }).select('*').single();
  await audit(staff.id, 'access_requested', userId);
  return res.status(200).json(accessView(data));
}

async function accessVerify(req, res, staff) {
  const userId = String(req.body?.user_id || '');
  if (!UUID.test(userId)) return res.status(400).json({ error: 'No company given' });
  const r = await latestRequest(staff.id, userId);
  if (!r || effectiveStatus(r) !== 'pending') return res.status(400).json({ error: 'There is no open request. Ask for access again.' });
  if (r.attempts >= MAX_ATTEMPTS) { await supabase.from('staff_access_requests').update({ status: 'expired' }).eq('id', r.id); return res.status(400).json({ error: 'Too many wrong codes. Ask for access again.' }); }
  if (!sameCode(r.code, String(req.body?.code || '').trim())) {
    await supabase.from('staff_access_requests').update({ attempts: r.attempts + 1 }).eq('id', r.id);
    await audit(staff.id, 'access_wrong_code', userId);
    return res.status(400).json({ error: 'That code is not right.' });
  }
  const now = Date.now();
  const { data } = await supabase.from('staff_access_requests').update({ status: 'granted', granted_at: new Date(now).toISOString(), access_expires_at: new Date(now + ACCESS_MINUTES * 60000).toISOString() }).eq('id', r.id).select('*').single();
  await audit(staff.id, 'access_granted', userId);
  return res.status(200).json(accessView(data));
}

async function accessEnd(req, res, staff) {
  const userId = String(req.body?.user_id || '');
  if (!UUID.test(userId)) return res.status(400).json({ error: 'No company given' });
  await supabase.from('staff_access_requests').update({ status: 'ended', ended_at: new Date().toISOString() }).eq('staff_id', staff.id).eq('user_id', userId).in('status', ['pending', 'granted']);
  await audit(staff.id, 'access_ended_by_staff', userId);
  return res.status(200).json({ state: 'ended' });
}

async function supportSession(req, res, staff) {
  const userId = String(req.body?.user_id || '');
  if (!UUID.test(userId)) return res.status(400).json({ error: 'No company given' });
  const grant = await activeGrant(supabase, staff.id, userId);
  if (!grant) return res.status(403).json({ error: 'Access has not been granted, or it has ended.' });
  const { data: au } = await supabase.auth.admin.getUserById(userId);
  if (!au?.user?.email) return res.status(404).json({ error: 'That account has no email to sign in with' });
  const { data, error } = await supabase.auth.admin.generateLink({ type: 'magiclink', email: au.user.email });
  const hashed = data?.properties?.hashed_token;
  if (error || !hashed) return res.status(500).json({ error: 'Could not open the account' });
  await audit(staff.id, 'open_support_session', userId, { grant_id: grant.id, until: grant.access_expires_at });
  // In the fragment (#), so the token is never sent to a server or kept in server logs.
  return res.status(200).json({ url: `https://www.noraworks.co.uk/#support=${encodeURIComponent(hashed)}` });
}

// Read-only diagnostics for finding faults. Client contact details, fees and email contents are deliberately not included.
async function accountData(req, res, staff) {
  const userId = String(req.query?.user_id || '');
  if (!UUID.test(userId)) return res.status(400).json({ error: 'No company given' });
  const grant = await activeGrant(supabase, staff.id, userId);
  if (!grant) return res.status(403).json({ error: 'Access has not been granted, or it has ended.' });
  const [integ, emailCount, latestEmail, projects, notices, letters, blocked] = await Promise.all([
    supabase.from('user_integrations').select('email_provider, storage_provider, gmail_refresh_token, outlook_refresh_token, google_drive_refresh_token, gmail_last_synced_at, updated_at').eq('user_id', userId).maybeSingle(),
    supabase.from('emails').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabase.from('emails').select('received_at').eq('user_id', userId).order('received_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('projects').select('id, ref, name, type, status, stage, created_at, aos').eq('user_id', userId).order('created_at', { ascending: false }).limit(100),
    supabase.from('notices').select('id, project_id, status, delivery_method, notice_date, created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(20),
    supabase.from('posted_letters').select('id, status, testmode, created_at, returned_reason').eq('user_id', userId).order('created_at', { ascending: false }).limit(20),
    supabase.from('entitlement_would_block').select('feature, reason, created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(20),
  ]);
  const i = integ.data || {};
  const emailConnected = i.email_provider === 'gmail' ? !!i.gmail_refresh_token : i.email_provider === 'outlook' ? !!i.outlook_refresh_token : false;
  const storageConnected = i.storage_provider === 'google_drive' ? !!i.google_drive_refresh_token : i.storage_provider === 'onedrive' ? !!i.outlook_refresh_token : false;
  await audit(staff.id, 'view_account_data', userId);
  return res.status(200).json({
    access_expires_at: grant.access_expires_at,
    connections: { email_provider: i.email_provider || null, email_connected: emailConnected, storage_provider: i.storage_provider || null, storage_connected: storageConnected, gmail_last_synced_at: i.gmail_last_synced_at || null },
    emails: { count: emailCount.count ?? 0, latest_received_at: latestEmail.data?.received_at || null },
    projects: (projects.data || []).map(p => ({ id: p.id, ref: p.ref, name: p.name, type: p.type, status: p.status, stage: p.stage, created_at: p.created_at, ao_count: Array.isArray(p.aos) ? p.aos.length : 0 })),
    notices: notices.data || [],
    letters: letters.data || [],
    blocked: blocked.data || [],
  });
}

async function act(req, res, staff) {
  const { user_id: userId, action } = req.body || {};
  if (!UUID.test(String(userId || ''))) return res.status(400).json({ error: 'No company given' });
  const result = await applyAdminAction(supabase, { actorId: staff.id, userId, action, body: req.body || {} });
  if (result.status === 200) await audit(staff.id, `action:${action}`, userId, { addons: req.body?.addons, days: req.body?.days, amount_pence: req.body?.amount_pence, until: req.body?.until });
  return res.status(result.status).json(result.body);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const op = String(req.query?.op || '');
  try {
    if (req.method === 'POST' && !String(req.headers['content-type'] || '').includes('application/json')) return res.status(415).json({ error: 'JSON only' });
    // Sign-in and enrolment are the only routes reachable without a session: limit them per source address (shared, persistent).
    if ((op === 'login' && req.method === 'POST') || (op === 'setup_info' && req.method === 'GET') || (op === 'setup_confirm' && req.method === 'POST')) {
      if (await throttled(req, res, 'staff-auth', { perIp: 20, windowMs: 15 * 60000 })) return;
    }
    if (op === 'login' && req.method === 'POST') return await login(req, res);
    if (op === 'setup_info' && req.method === 'GET') return await setupInfo(req, res);
    if (op === 'setup_confirm' && req.method === 'POST') return await setupConfirm(req, res);

    const staff = await staffFromRequest(supabase, req);
    if (!staff) return res.status(401).json({ error: 'Not signed in' });
    if (op === 'me') return res.status(200).json({ staff: { email: staff.email, name: staff.name } });
    if (op === 'logout' && req.method === 'POST') {
      await supabase.from('staff_sessions').update({ revoked_at: new Date().toISOString() }).eq('token_hash', sha256(readCookie(req)));
      res.setHeader('Set-Cookie', clearCookie);
      return res.status(200).json({ ok: true });
    }
    if (op === 'search' && req.method === 'GET') return await search(req, res, staff);
    if (op === 'company' && req.method === 'GET') return await company(req, res, staff);
    if (op === 'billing' && req.method === 'GET') return await billing(req, res, staff);
    if (op === 'subscription_start' && req.method === 'POST') return await subscriptionStart(req, res, staff);
    if (op === 'invoice_generate' && req.method === 'POST') return await invoiceGenerate(req, res, staff);
    if (op === 'invoice_mark' && req.method === 'POST') return await invoiceMark(req, res, staff);
    if (op === 'invoice_download' && req.method === 'GET') return await invoiceDownload(req, res, staff);
    if (op === 'invoice_email' && req.method === 'POST') return await invoiceEmail(req, res, staff);
    if (op === 'access_status' && req.method === 'GET') return await accessStatus(req, res, staff);
    if (op === 'access_request' && req.method === 'POST') return await accessRequest(req, res, staff);
    if (op === 'access_verify' && req.method === 'POST') return await accessVerify(req, res, staff);
    if (op === 'access_end' && req.method === 'POST') return await accessEnd(req, res, staff);
    if (op === 'support_session' && req.method === 'POST') return await supportSession(req, res, staff);
    if (op === 'data' && req.method === 'GET') return await accountData(req, res, staff);
    if (op === 'dashboard' && req.method === 'GET') return await dashboard(req, res);
    if (op === 'ticket' && req.method === 'GET') return await ticketDetail(req, res, staff);
    if (op === 'ticket_reply' && req.method === 'POST') return await ticketReply(req, res, staff);
    if (op === 'ticket_status' && req.method === 'POST') return await ticketStatus(req, res, staff);
    if (op === 'action' && req.method === 'POST') return await act(req, res, staff);
    return res.status(404).json({ error: 'Unknown request' });
  } catch (err) {
    console.error('[staff]', op, err.message);
    return res.status(500).json({ error: 'Something went wrong' });
  }
}
