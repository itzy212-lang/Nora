// Calls to /api/staff. The session lives in an HttpOnly cookie, so nothing secret is ever held in the page.
export async function staffCall(op, { method = 'GET', query = {}, body } = {}) {
  const qs = new URLSearchParams({ op, ...query }).toString();
  const res = await fetch(`/api/staff?${qs}`, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(json.error || 'Something went wrong'); e.status = res.status; throw e; }
  return json;
}
