// What the licence details form starts with, taken from the project and the chosen adjoining owner.
// The labels, figures and clauses start from the template defaults; only names and addresses come from the project.

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

export function houseNumber(address) {
  const m = /^\D*(\d+)/.exec(clean(address));
  return m ? parseInt(m[1], 10) : Infinity;
}

// Adjoining owners in house-number order (the same rule every project list follows).
export function sortedAos(project = {}) {
  const aos = Array.isArray(project.aos) ? project.aos : [];
  return [...aos].sort((a, b) => {
    const aa = clean(a.premise || a.address || a.reg_addr);
    const bb = clean(b.premise || b.address || b.reg_addr);
    const na = houseNumber(aa);
    const nb = houseNumber(bb);
    return na !== nb ? na - nb : aa.localeCompare(bb);
  });
}

export function aoOptionLabel(ao = {}) {
  const addr = clean(ao.premise || ao.address || ao.reg_addr);
  const name = [ao.name, ao.name2].filter(Boolean).map(clean).join(' & ');
  return [addr, name].filter(Boolean).join(' - ') || 'Adjoining owner';
}

export function licenceMetaFromProject(project = {}, ao = null) {
  const site = clean(project.bo_premise_address || project.address || project.premise_address);
  const boNames = project.bo_company
    ? [project.bo_company]
    : [project.bo_1_name || project.bo, project.bo_2_name].filter(Boolean);
  const neighbouring = ao ? clean(ao.premise || ao.address || ao.reg_addr) : '';
  return {
    bo_names: boNames,
    bo_address: clean(project.bo_service_address || project.bo_address) || site,
    site_address: site,
    ao_names: ao ? [ao.name, ao.name2].filter(Boolean) : [],
    ao_address: ao ? clean(ao.service_address || ao.reg_addr || ao.premise || ao.address) : '',
    neighbouring_address: neighbouring,
  };
}
