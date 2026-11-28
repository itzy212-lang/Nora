// api/lib/extras.js
//
// 28 Nov 2026. Prepaid credit for extras (posted letters first). Balance = credit added (table extras_credits)
// minus what real letters have cost (posted_letters: price + VAT, test letters excluded). Spent is read from the
// letters themselves so it can never drift from what was actually posted. Same for every user and provider.

export const MAX_CREDIT_CHANGE_PENCE = 100000; // £1,000 in one go

/** Pure: the numbers, given the rows. */
export function balanceFrom(credits = [], letters = []) {
  const added = credits.reduce((n, c) => n + (Number(c.amount_pence) || 0), 0);
  const spent = letters
    .filter(l => !l.testmode)
    .reduce((n, l) => n + (Number(l.price_net_pence) || 0) + (Number(l.vat_pence) || 0), 0);
  return { added_pence: added, spent_pence: spent, balance_pence: added - spent };
}

export async function extrasBalance(supabase, userId) {
  const [{ data: credits }, { data: letters }] = await Promise.all([
    supabase.from('extras_credits').select('amount_pence').eq('user_id', userId),
    supabase.from('posted_letters').select('price_net_pence, vat_pence, testmode').eq('user_id', userId),
  ]);
  return balanceFrom(credits || [], letters || []);
}

/** Many users at once (Admin page). Returns Map(userId -> balance numbers). */
export async function extrasBalances(supabase) {
  const [{ data: credits }, { data: letters }] = await Promise.all([
    supabase.from('extras_credits').select('user_id, amount_pence'),
    supabase.from('posted_letters').select('user_id, price_net_pence, vat_pence, testmode'),
  ]);
  const ids = new Set([...(credits || []).map(c => c.user_id), ...(letters || []).map(l => l.user_id)]);
  const out = new Map();
  for (const id of ids) out.set(id, balanceFrom((credits || []).filter(c => c.user_id === id), (letters || []).filter(l => l.user_id === id)));
  return out;
}

export const poundsText = pence => `£${(Math.abs(pence) / 100).toFixed(2)}`;
