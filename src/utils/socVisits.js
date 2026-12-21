// Every Schedule of Condition visit for an adjoining owner is kept as its own entry (ao.soc_visits), so booking a second one never
// overwrites the first and both dates are there for the award. The single-date fields the rest of the app reads
// (soc_agreed_date, soc_status ...) are always worked out from the list: they show the most recent visit that has not been cancelled.

export const SOC_STATUSES = ['booked', 'complete', 'cancelled'];

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const day = (v) => str(v).slice(0, 10);
export const newVisitId = () => `soc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

function normaliseVisit(v = {}) {
  const status = SOC_STATUSES.includes(str(v.status).toLowerCase()) ? str(v.status).toLowerCase() : 'booked';
  return { id: str(v.id) || newVisitId(), date: day(v.date), time: str(v.time), status, task_id: str(v.task_id ?? v.taskId) };
}

/** The AO's visits, oldest first. An AO saved before visits existed gets one visit made from its single date. */
export function getSocVisits(ao = {}) {
  const list = Array.isArray(ao?.soc_visits) ? ao.soc_visits : null;
  if (list) return sortVisits(list.map(normaliseVisit).filter((v) => v.date));
  const legacy = day(ao?.soc_agreed_date || ao?.soc_date || ao?.socDate || ao?.socAgreedDate || ao?.schedule_of_condition_date);
  if (!legacy) return [];
  return [normaliseVisit({ date: legacy, time: ao?.soc_time || ao?.socTime, status: ao?.soc_status || 'booked', task_id: ao?.soc_task_id })];
}

export function sortVisits(visits) {
  return [...visits].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export const liveVisits = (visits) => visits.filter((v) => v.status !== 'cancelled');

/** The visit the AO card shows: the most recent one that has not been cancelled. */
export function latestVisit(visits) {
  const live = liveVisits(sortVisits(visits));
  return live.length ? live[live.length - 1] : null;
}

/** The single-date fields, worked out from a list of visits. */
export function socFieldsFromVisits(visits) {
  const list = sortVisits(visits.map(normaliseVisit).filter((v) => v.date));
  const last = latestVisit(list);
  return {
    soc_visits: list,
    soc_agreed_date: last ? last.date : null,
    soc_date: last ? last.date : null,
    socDate: last ? last.date : null,
    socAgreedDate: last ? last.date : null,
    soc_time: last ? last.time : '',
    soc_status: last ? last.status : null,
    soc_task_id: last ? last.task_id : '',
  };
}

/** Adds a visit, or updates the one it belongs to (same diary task, otherwise same date). Never replaces a different visit. */
export function upsertVisit(visits, { date, time, status, taskId }) {
  const d = day(date);
  const list = visits.map(normaliseVisit);
  if (!d) return list;
  let i = taskId ? list.findIndex((v) => v.task_id === str(taskId)) : -1;
  if (i < 0) i = list.findIndex((v) => v.date === d && !v.task_id);
  if (i < 0) i = list.findIndex((v) => v.date === d);
  const next = { date: d, time: str(time), status: status || 'booked', task_id: str(taskId) };
  if (i >= 0) list[i] = { ...list[i], ...next, task_id: next.task_id || list[i].task_id };
  else list.push(normaliseVisit(next));
  return list;
}

/** Removes only the visit made from this diary task. With no task given it removes nothing. */
export function removeVisitForTask(visits, taskId) {
  return visits.map(normaliseVisit).filter((v) => !taskId || v.task_id !== str(taskId));
}

const ordinal = (n) => (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'));
export function longDay(iso) {
  const [y, m, d] = day(iso).split('-').map(Number);
  if (!y || !m || !d) return day(iso);
  return `${d}${ordinal(d)} ${new Date(y, m - 1, d).toLocaleString('en-GB', { month: 'long' })} ${y}`;
}

/** "9th December 2026" or "9th December 2026 and 22nd January 2027": every visit that went ahead or is booked, oldest first. */
export function allSocDatesText(ao) {
  const dates = [...new Set(liveVisits(getSocVisits(ao)).map((v) => v.date))].map(longDay);
  if (dates.length <= 1) return dates[0] || '';
  return `${dates.slice(0, -1).join(', ')} and ${dates[dates.length - 1]}`;
}
