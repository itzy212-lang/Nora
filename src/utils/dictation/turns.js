// Turns the stream of messages from the speech service into the text to show. Pure, so it is tested without a microphone.
// `committed` is finished text; `live` is the sentence still being spoken (it changes as the words firm up).

export const emptyText = () => ({ committed: '', live: '', order: -1 });

const join = (a, b) => (a && b ? `${a} ${b}` : a || b);

export function applyMessage(s, m) {
  if (!m || m.type !== 'Turn' || typeof m.transcript !== 'string') return s;
  const order = typeof m.turn_order === 'number' ? m.turn_order : s.order;
  // A sentence is final only when it has ended AND been formatted (the unformatted copy of a finished turn is followed by the formatted one).
  if (m.end_of_turn && m.turn_is_formatted) return { committed: join(s.committed, m.transcript.trim()), live: '', order };
  return { ...s, live: m.transcript.trim(), order };
}

/** Everything said so far, including the sentence in progress. */
export const spoken = (s) => join(s.committed, s.live);

/** Adds what was spoken to the text that was already in the box, with one space between. */
export const joinBase = (base, said) => {
  const b = String(base || '').replace(/\s+$/, '');
  return b && said ? `${b} ${said}` : b || said || '';
};
