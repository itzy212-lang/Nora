// api/tickets.js  (customers: the signed-in user's own support tickets)
//
//   GET  /api/tickets            -> my tickets, newest activity first
//   GET  /api/tickets?id=        -> one of my tickets with its messages (private staff notes are never included)
//   POST /api/tickets            { subject, message, page }       open a new ticket
//   POST /api/tickets            { ticket_id, message }           reply; reopens a finished or waiting ticket
// Works for every user whatever their plan or providers (a locked account can still ask for help).
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { describeAccess } from './lib/entitlements.js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const MAX_PER_HOUR = 5;
const clean = (s, n) => String(s || '').replace(/\u0000/g, '').trim().slice(0, n);

export default async function handler(req, res) {
  const h = req.headers?.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : null;
  if (!token) return res.status(401).json({ error: 'Not signed in' });
  const { data: { user }, error: authError } = await supabase.auth.getUser(token);
  if (authError || !user?.id) return res.status(401).json({ error: 'Not signed in' });

  try {
    if (req.method === 'GET') {
      const id = req.query?.id;
      if (id) {
        const { data: t } = await supabase.from('tickets').select('*').eq('id', String(id)).eq('user_id', user.id).maybeSingle();
        if (!t) return res.status(404).json({ error: 'Ticket not found' });
        const { data: msgs } = await supabase.from('ticket_messages').select('id, created_at, author, body').eq('ticket_id', t.id).neq('author', 'note').order('created_at');
        return res.status(200).json({ ticket: t, messages: msgs || [] });
      }
      const { data } = await supabase.from('tickets').select('id, subject, status, created_at, last_message_at, last_from').eq('user_id', user.id).order('last_message_at', { ascending: false }).limit(100);
      return res.status(200).json({ tickets: data || [] });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    const message = clean(req.body?.message, 5000);
    if (!message) return res.status(400).json({ error: 'Please write a message' });
    const now = new Date().toISOString();

    if (req.body?.ticket_id) {
      const { data: t } = await supabase.from('tickets').select('id').eq('id', String(req.body.ticket_id)).eq('user_id', user.id).maybeSingle();
      if (!t) return res.status(404).json({ error: 'Ticket not found' });
      await supabase.from('ticket_messages').insert({ ticket_id: t.id, author: 'customer', body: message });
      await supabase.from('tickets').update({ status: 'open', last_from: 'customer', last_message_at: now, updated_at: now, closed_at: null }).eq('id', t.id);
      return res.status(200).json({ ok: true });
    }

    const subject = clean(req.body?.subject, 150);
    if (!subject) return res.status(400).json({ error: 'Please add a subject' });
    const { count } = await supabase.from('tickets').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('created_at', new Date(Date.now() - 3600000).toISOString());
    if ((count || 0) >= MAX_PER_HOUR) return res.status(429).json({ error: 'You have sent several tickets in the last hour. Please add to an existing one or try again later.' });
    const { data: plan } = await supabase.from('user_plans').select('*').eq('user_id', user.id).maybeSingle();
    const { data: t, error } = await supabase.from('tickets').insert({ user_id: user.id, user_email: user.email || null, subject, page: clean(req.body?.page, 60) || null, plan_label: describeAccess(plan || null).label }).select('id').single();
    if (error) return res.status(500).json({ error: 'Could not save your ticket' });
    await supabase.from('ticket_messages').insert({ ticket_id: t.id, author: 'customer', body: message });
    return res.status(200).json({ ok: true, id: t.id });
  } catch (err) {
    console.error('[tickets]', err.message);
    return res.status(500).json({ error: 'Something went wrong' });
  }
}
