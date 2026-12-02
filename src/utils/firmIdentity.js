// The signed-in subscriber's own surveyor name, firm and qualifications (from their firm settings), cached for the
// session so document builders can use them synchronously. Nothing here is a fixed person: until a subscriber has set
// their details the values are empty, and callers must leave the field blank rather than invent a name.
let identity = { surveyorName: '', firmName: '', qualifications: '' };

export const getFirmIdentity = () => identity;
export const clearFirmIdentity = () => { identity = { surveyorName: '', firmName: '', qualifications: '' }; };

export async function loadFirmIdentity() {
  try {
    const { default: sb } = await import('../supabaseClient'); // loaded on demand so pure builders stay testable
    const { data } = await sb.from('firm_settings').select('surveyor_name,firm_name,trading_name,qualifications').limit(1).maybeSingle();
    identity = {
      surveyorName: String(data?.surveyor_name || '').trim(),
      firmName: String(data?.firm_name || data?.trading_name || '').trim(),
      qualifications: String(data?.qualifications || '').trim(),
    };
  } catch { /* leave whatever was there; document builders handle empty */ }
  return identity;
}
