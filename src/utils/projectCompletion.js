// Whether a project can be marked complete, from each adjoining owner's position.
//   consented outright (no Schedule of Condition)  -> nothing further, counts as done
//   consented subject to a Schedule of Condition   -> done only once the SoC has been generated
//   dissented / surveyor appointed / award in progress -> done only once the award has been served
//   anything else (no response yet, notice not served...) -> not done
// Same for every user. Acting for the adjoining owner's side is never held to this check (the other
// side prepares and serves the award), so callers skip it for that role.

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const DISSENT = ['dissented', 'surveyor_appointed', 'award_in_progress'];

export function socGeneratedFor(ao, reports = []) {
  if (String(ao?.soc_status || '').toLowerCase() === 'complete') return true;
  const key = ao?.id != null ? String(ao.id) : '';
  const addrs = [ao?.premise, ao?.address, ao?.reg_addr, ao?.service_address].map(norm).filter(a => a.length > 6);
  return (reports || []).some(r => {
    if (r.ao_id) return String(r.ao_id) === key;
    const ra = norm(r.ao_address);
    return ra.length > 6 && addrs.some(a => a === ra || a.includes(ra) || ra.includes(a));
  });
}

/** Returns { ok, blockers: [{ name, reason }] }. */
export function completionCheck(aos = [], socReports = []) {
  const blockers = [];
  for (const ao of aos) {
    const name = ao.name || 'an adjoining owner';
    const status = String(ao.status || '').toLowerCase();
    const served = !!(ao.award_served_date || ao.awardServedDate) || ['complete', 'award_served'].includes(status);
    if (served) continue;
    if (status === 'consent' || status === 'consent_soc' || status === 'consented') {
      const needsSoc = status === 'consent_soc' || !!ao.soc_required;
      if (needsSoc && !socGeneratedFor(ao, socReports)) blockers.push({ name, reason: 'consented subject to a Schedule of Condition, which has not been generated yet' });
      continue;
    }
    if (DISSENT.includes(status)) { blockers.push({ name, reason: 'dissented and the award has not been served yet' }); continue; }
    blockers.push({ name, reason: 'has not yet consented or dissented' });
  }
  return { ok: blockers.length === 0, blockers };
}
