// Spell checking and auto-capitals for the email composer. Pure functions only, so they can be tested; the editor wiring is in
// components/email/useComposerSpell.js and the dictionary loading is in utils/spellDictionary.js.

/** Words a party wall practice uses that a general UK dictionary may not know. Users can add their own on top. */
export const PARTY_WALL_WORDS = [
  'adjoining', 'abutting', 'awardee', 'damp-proof', 'datum', 'party', 'wall', 'schedule', 'surveyor', 'surveyors', 'ACIArb', 'MIPWS',
  'underpinning', 'footings', 'foundations', 'excavation', 'excavations', 'notifiable', 'notifiable', 'dissent', 'dissented',
  'awarded', 'counternotice', 'counter-notice', 'subfloor', 'loft', 'parapet', 'chimney', 'chimneys', 'flashing', 'soffit', 'fascia',
  'rendering', 'pointing', 'repointing', 'lintel', 'lintels', 'joists', 'purlin', 'purlins', 'RSJ', 'RSJs', 'DPC', 'DPM', 'CDM', 'SOC',
  'LPA', 'lessee', 'lessor', 'leaseholder', 'freeholder', 'freeholders', 'tenancy', 'tenancies', 'dilapidations', 'indemnity',
  'Faculty', 'ArbiterSurvey', 'sq1consulting',
];

// A full stop after one of these does not end a sentence.
const ABBREVIATIONS = new Set([
  'e.g', 'i.e', 'etc', 'no', 'nos', 'approx', 'mr', 'mrs', 'ms', 'dr', 'st', 'vs', 'cf', 'ref', 'tel', 'inc', 'ltd', 'co', 'fig', 'para',
  'sec', 'ss', 'prof', 'rev', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'e.g.', 'i.e.',
]);

/**
 * Should the letter about to be typed be a capital? True at the start of the email or of a line/paragraph, and after a full stop,
 * question mark or exclamation mark followed by a space, unless the full stop belongs to an abbreviation such as "e.g." or "No.".
 * @param {string} textBefore all the text before the caret in the same block (line breaks as "\n")
 */
export function shouldCapitalise(textBefore = '') {
  const segment = String(textBefore).split('\n').pop();
  if (segment.trim() === '') return true; // start of the email, or of a new line
  const m = segment.match(/(\S*)([.!?]+)["')\]]*\s+$/);
  if (!m) return false;
  const token = m[1].toLowerCase();
  if (m[2] === '.' && (ABBREVIATIONS.has(token) || ABBREVIATIONS.has(`${token}.`))) return false;
  return true;
}

const URLISH = /@|:\/\/|www\.|\.(com|co\.uk|org|net|uk)\b/i;
const WORD = /[\p{L}][\p{L}'’]*/gu;

/**
 * Finds misspelt words in a piece of text.
 * @param {string} text
 * @param {{ isCorrect: (w: string) => boolean, ignore?: Set<string>, startsSentence?: boolean, caretIndex?: number|null }} opts
 *   isCorrect: dictionary check. ignore: lower-case words to leave alone.
 *   startsSentence: whether the text begins a sentence (so a leading capital is not a name).
 *   caretIndex: where the caret is; the word being typed (caret at its end) is not flagged yet.
 * @returns {{ word: string, start: number, end: number }[]}
 */
export function findMisspellings(text = '', { isCorrect, ignore = new Set(), startsSentence = false, caretIndex = null } = {}) {
  const found = [];
  const tokenRx = /\S+/g;
  let t;
  while ((t = tokenRx.exec(text))) {
    const token = t[0];
    if (URLISH.test(token) || /\d/.test(token)) continue;
    WORD.lastIndex = 0;
    let w;
    while ((w = WORD.exec(token))) {
      const word = w[0];
      const start = t.index + w.index;
      const end = start + word.length;
      if (word.length < 2) continue;
      if (word === word.toUpperCase()) continue; // acronyms: RSJ, DPC
      if (ignore.has(word.toLowerCase())) continue;
      if (caretIndex !== null && caretIndex === end) continue; // still being typed
      const capitalised = /^\p{Lu}/u.test(word);
      if (capitalised) {
        const before = text.slice(0, start);
        const atSentenceStart = start === 0 ? startsSentence : /([.!?]["')\]]*\s+|\n\s*)$/.test(before);
        if (!atSentenceStart) continue; // a name or place mid-sentence
      }
      // Hyphenated words are checked part by part (the regex already splits them).
      if (!isCorrect(word.replace(/’/g, "'"))) found.push({ word, start, end });
    }
  }
  return found;
}

/** Gives a suggestion the capitalisation of the word it replaces. */
export function matchCase(suggestion, original) {
  if (!suggestion) return suggestion;
  if (original && original === original.toUpperCase() && original.length > 1) return suggestion.toUpperCase();
  if (/^\p{Lu}/u.test(original || '')) return suggestion.charAt(0).toUpperCase() + suggestion.slice(1);
  return suggestion;
}
