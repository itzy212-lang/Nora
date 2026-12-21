// api/user-dictionary.js
// The signed-in user's own spelling words for the email composer (words they chose "Add to dictionary" for).
//   GET  -> { words: [...] }
//   POST { word } -> adds one word for this user
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { withUser } from './lib/api-auth.js';

const sbClient = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

export function cleanWord(w) {
  const word = String(w || '').trim();
  if (word.length < 2 || word.length > 60) return null;
  if (!/^[\p{L}][\p{L}'’-]*$/u.test(word)) return null;
  return word.replace(/’/g, "'");
}

async function handler(req, res, auth) {
  try {
    const sb = sbClient();
    const userId = auth?.userId;
    if (!userId) return res.status(401).json({ error: 'Not signed in' });
    if (req.method === 'GET') {
      const { data, error } = await sb.from('user_spell_words').select('word').eq('user_id', userId).order('word').limit(5000);
      if (error) throw new Error(error.message);
      return res.status(200).json({ words: (data || []).map((r) => r.word) });
    }
    if (req.method === 'POST') {
      const word = cleanWord(req.body?.word);
      if (!word) return res.status(400).json({ error: 'That is not a word that can be added' });
      const { error } = await sb.from('user_spell_words').upsert({ user_id: userId, word }, { onConflict: 'user_id,word', ignoreDuplicates: true });
      if (error) throw new Error(error.message);
      return res.status(200).json({ ok: true, word });
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('[user-dictionary] failed:', err.message);
    return res.status(500).json({ error: err.message });
  }
}

export default withUser(handler);
