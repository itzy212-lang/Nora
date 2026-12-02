// The secret in a public link (/loa/sign/..., /respond/...). New links carry it after a "#": the part after a # is
// never sent to the server, so it cannot appear in Vercel's request logs. Links already sent by email carry it in the
// path and keep working.
const RE = /^[A-Za-z0-9_-]{32}$/;
export function readLinkToken() {
  try {
    const frag = decodeURIComponent((window.location.hash || '').replace(/^#/, '').replace(/^t=/, ''));
    if (RE.test(frag)) return frag;
    return window.location.pathname.split('/').filter(Boolean).find(seg => RE.test(seg)) || '';
  } catch { return ''; }
}
