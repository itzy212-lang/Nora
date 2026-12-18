// Reads a project's new documents into Nora's project memory (api/index-project-documents.js). Shared by the project
// page (quietly, when it opens) and Project Chat (just before Nora answers, so a file saved a moment ago is already known).
const lastRun = new Map();   // project id -> time of the last completed check
const inFlight = new Map();  // project id -> the check that is running now

export function projectHasFolder(project) {
  return !!(project?.onedrive_folder_id || project?.google_drive_folder_id);
}

async function runOnce(projectId) {
  for (let i = 0; i < 12; i++) {
    const res = await fetch('/api/index-project-documents', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, max_files: 4 }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return false;
    if (d.done) return true;
  }
  return false;
}

/** Check the project's folder for new files. Skipped if checked within `minAgeMs`. Never throws. */
export function freshenProjectDocuments(project, { minAgeMs = 60 * 1000 } = {}) {
  const id = project?.id;
  if (!id || !projectHasFolder(project)) return Promise.resolve(false);
  if (inFlight.has(id)) return inFlight.get(id);
  if (Date.now() - (lastRun.get(id) || 0) < minAgeMs) return Promise.resolve(true);
  const p = runOnce(id).then(ok => { if (ok) lastRun.set(id, Date.now()); return ok; }).catch(() => false).finally(() => inFlight.delete(id));
  inFlight.set(id, p);
  return p;
}

/** As above, but never makes the caller wait longer than `ms`: the check carries on in the background. */
export function freshenProjectDocumentsWithin(project, ms = 20000) {
  return Promise.race([freshenProjectDocuments(project), new Promise(r => setTimeout(() => r(false), ms))]);
}
