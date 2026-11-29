// A project is finished once "Project Complete" has been pressed (status award_served; older rows may say 'complete' or 'closed').
// Finished projects stay under "Award Served" in the project list, and are left out of every pick-a-project dropdown.
export const isFinishedProject = p => ['award_served', 'complete', 'closed'].includes(String(p?.status || '').toLowerCase());

/** Projects to offer in a dropdown. `keepId` keeps the one already chosen, so editing an old item doesn't blank it. */
export const pickableProjects = (projects = [], keepId = null) =>
  (Array.isArray(projects) ? projects : []).filter(p => !isFinishedProject(p) || (keepId != null && keepId !== '' && String(p.id) === String(keepId)));
