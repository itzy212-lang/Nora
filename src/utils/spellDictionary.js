// Loads the UK English dictionary once (a free Hunspell dictionary, checked inside the browser; nothing is sent anywhere) and
// the signed-in user's own added words. Fetched only when the composer opens, then cached by the browser and the service worker.
import { PARTY_WALL_WORDS } from './spellcheck';

let loading = null;
let speller = null;
const ignored = new Set(); // "Ignore" is for this session only

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url}`);
  return res.text();
}

export function loadSpeller() {
  if (speller) return Promise.resolve(speller);
  if (!loading) {
    loading = (async () => {
      const [{ default: nspell }, aff, dic, mine] = await Promise.all([
        import('nspell'),
        fetchText('/dictionaries/en-GB.aff'),
        fetchText('/dictionaries/en-GB.dic'),
        fetch('/api/user-dictionary').then((r) => (r.ok ? r.json() : { words: [] })).catch(() => ({ words: [] })),
      ]);
      const s = nspell(aff, dic);
      PARTY_WALL_WORDS.forEach((w) => s.add(w));
      (mine.words || []).forEach((w) => s.add(w));
      speller = s;
      return s;
    })().catch((e) => { loading = null; throw e; });
  }
  return loading;
}

export const ignoredWords = ignored;
export const ignoreWord = (word) => ignored.add(String(word).toLowerCase());

/** Adds a word for this user (saved to their account so it follows them to every device). */
export async function addUserWord(word) {
  const w = String(word || '').trim();
  if (!w) return;
  if (speller) speller.add(w);
  try {
    await fetch('/api/user-dictionary', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ word: w }) });
  } catch { /* the word still works for this session */ }
}
