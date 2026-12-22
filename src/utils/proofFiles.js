// Prepares a proof-of-postage file for upload: photos are shrunk (a phone photo is several MB, a receipt needs about 1800px), PDFs are
// sent as they are. The server accepts up to 3 MB.
export const MAX_PROOF_BYTES = 3.2 * 1024 * 1024;

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(new Error('Could not read the file'));
  r.readAsDataURL(blob);
});

async function shrinkImage(file, maxSide = 1800, quality = 0.82) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not shrink the photo'))), 'image/jpeg', quality));
}

/** @returns {{ filename: string, mime: string, base64: string }} */
export async function prepareProofFile(file) {
  if (!file) throw new Error('No file chosen');
  if (file.type === 'application/pdf') {
    if (file.size > MAX_PROOF_BYTES) throw new Error('That PDF is over 3 MB. Please send a smaller one, or a photo of the receipt.');
    return { filename: file.name, mime: file.type, base64: await toBase64(file) };
  }
  if (!/^image\//.test(file.type)) throw new Error('Please choose a photo or a PDF.');
  const blob = file.size > 900 * 1024 || !/jpeg|png/.test(file.type) ? await shrinkImage(file) : file;
  if (blob.size > MAX_PROOF_BYTES) throw new Error('That photo is still too large after shrinking. Please try another.');
  const name = String(file.name || 'proof.jpg').replace(/\.[A-Za-z0-9]+$/, '') + (blob === file ? (file.type === 'image/png' ? '.png' : '.jpg') : '.jpg');
  return { filename: name, mime: blob.type || 'image/jpeg', base64: await toBase64(blob) };
}
