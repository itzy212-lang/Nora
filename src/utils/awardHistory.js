// Every award served on an adjoining owner is kept as its own entry (ao.award_history), like SOC visits, so serving a second one never
// overwrites the first and a mistaken one can be corrected or deleted. award_served_date is always worked out from the list (latest).

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const day = (v) => str(v).slice(0, 10);
export const AWARD_METHODS = ['emailed', 'posted', 'self_posted', 'saved'];
export const newAwardId = () => `aw_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

function normalise(a = {}) {
  const method = AWARD_METHODS.includes(str(a.method)) ? str(a.method) : '';
  return { id: str(a.id) || newAwardId(), date: day(a.date), method, proof: Array.isArray(a.proof) ? a.proof : [] };
}

/** The AO's served awards, oldest first. An AO saved before this existed gets one entry made from its single date. */
export function getAwardHistory(ao = {}) {
  const list = Array.isArray(ao?.award_history) ? ao.award_history : null;
  const sorted = (xs) => [...xs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (list) return sorted(list.map(normalise).filter((a) => a.date));
  const legacy = day(ao?.award_served_date || ao?.awardServedDate);
  return legacy ? [normalise({ date: legacy })] : [];
}

/** The single-date fields, worked out from the list. Deleting the last award takes an "award served" owner back to "award". */
export function awardFieldsFromHistory(history, ao = {}) {
  const list = history.map(normalise).filter((a) => a.date).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const last = list.length ? list[list.length - 1] : null;
  const out = { award_history: list, award_served_date: last ? last.date : null, awardServedDate: last ? last.date : null };
  if (!last && String(ao?.status || '').toLowerCase() === 'award_served') out.status = (ao.award_generated_at || ao.awardGeneratedAt) ? 'award' : 'dissent';
  if (last && !['complete'].includes(String(ao?.status || '').toLowerCase())) out.status = 'award_served';
  return out;
}

/** Serving an award adds an entry. */
export function addAward(ao, { date, method = '' }) {
  return awardFieldsFromHistory([...getAwardHistory(ao), normalise({ date, method })], ao);
}
