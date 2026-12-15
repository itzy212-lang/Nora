// Sending a big file to OneDrive or Google Drive in pieces. The browser can only send about 3 MB to Nora at a time,
// so it starts an upload, then sends the file one piece after another; Nora passes each piece on to the provider.
// The provider's own upload address is handed to the browser and back, so Nora itself keeps nothing between pieces.

// Every piece except the last must be a multiple of 320 KiB (OneDrive) and of 256 KiB (Google Drive): 2.5 MiB is both.
export const UPLOAD_PIECE_BYTES = 2621440;

// The upload address comes back from the browser, so only ever call the providers' own hosts, over https.
const HOSTS = /(^|\.)(sharepoint\.com|onedrive\.com|1drv\.com|live\.com|microsoft\.com|googleapis\.com)$/i;
export function isAllowedUploadUrl(value) {
  try {
    const u = new URL(String(value));
    return u.protocol === 'https:' && HOSTS.test(u.hostname);
  } catch { return false; }
}

export function parseRange(offset, total, length) {
  const o = Number(offset); const t = Number(total); const l = Number(length);
  if (![o, t, l].every(Number.isSafeInteger) || o < 0 || l <= 0 || t <= 0 || o + l > t) return null;
  return { start: o, end: o + l - 1, total: t, header: `bytes ${o}-${o + l - 1}/${t}` };
}
