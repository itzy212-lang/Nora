export function proofFileName(kind, dateIso, address, filename) {
  const ext = (String(filename || '').match(/\.([A-Za-z0-9]{2,5})$/) || [, 'jpg'])[1].toLowerCase();
  const what = kind === 'award' ? 'award' : 'notice';
  const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();
  return `${safe(`Proof of postage - ${what}${dateIso ? ` ${dateIso}` : ''}${address ? ` - ${address}` : ''}`).slice(0, 120)}.${ext}`;
}
