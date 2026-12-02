// A subscriber's own letterhead details (name, firm, contact), read from their firm settings, for generated documents.
// Never falls back to another person's details: a missing value is returned as an empty string and the document
// simply leaves it out.
import { createClient } from '@supabase/supabase-js';

let client;
const db = () => (client ||= createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }));
const s = (v) => String(v ?? '').trim();

export async function loadFirmProfile(userId, supabase = db()) {
  let row = null;
  if (userId) {
    const { data } = await supabase.from('firm_settings')
      .select('surveyor_name,qualifications,firm_name,trading_name,email,tel,website,footer_text,bank_name')
      .eq('user_id', userId).maybeSingle();
    row = data || null;
  }
  const surveyorName = s(row?.surveyor_name);
  const qualifications = s(row?.qualifications);
  return {
    surveyorName,
    surveyorFull: [surveyorName, qualifications].filter(Boolean).join(' '),
    firstName: surveyorName.split(/\s+/)[0] || '',
    firmName: s(row?.firm_name || row?.trading_name),
    email: s(row?.email),
    tel: s(row?.tel),
    website: s(row?.website),
    footer: s(row?.footer_text),
    bankName: s(row?.bank_name),
  };
}

/** "a  |  b  |  c" from whichever parts exist. */
export const joinParts = (parts, sep = '  |  ') => parts.map(s).filter(Boolean).join(sep);
