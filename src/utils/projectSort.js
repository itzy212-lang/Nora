// One place for putting a project dropdown into order: by the street number at
// the start of the address shown in the option (7 Village Close before 8
// Village Close before 45 Gorringe Park Avenue), then alphabetically.
// Addresses with no leading number go to the end.
export const projectOptionAddress = p =>
  String(p?.bo_premise_address || p?.bo_address || p?.address || p?.name || p?.bo || p?.ref || '').trim();

export const sortProjectsByAddress = (projects = []) => {
  const num = p => {
    const m = projectOptionAddress(p).match(/^\s*(\d+)/);
    return m ? parseInt(m[1], 10) : Infinity;
  };
  return [...(Array.isArray(projects) ? projects : [])].sort((a, b) => {
    const nA = num(a), nB = num(b);
    if (nA !== nB) return nA - nB;
    return projectOptionAddress(a).localeCompare(projectOptionAddress(b), undefined, { numeric: true, sensitivity: 'base' });
  });
};
