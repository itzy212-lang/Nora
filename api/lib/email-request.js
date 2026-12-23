// Working out which emails the user is asking the main chat to find, without an email being linked to the chat.

// "find an email from Rob French", "the email from rob french about the party wall", "add Rob French to my contacts".
export function extractEmailSenderFromPrompt(prompt = '') {
  const text = String(prompt || '');
  const patterns = [
    /(?:open|find|read|get|load|pull up|show me|look at)(?:\s+(?:an?|the))?\s+email\s+from\s+([a-z][a-z '\-]+?)(?:\s*[,\.!?]|$|\s+and\s|\s+then|\s+read|\s+attach|\s+draw)/i,
    /email\s+from\s+([a-z][a-z '\-]+?)(?:\s*[,\.!?]|$|\s+and\s|\s+then|\s+about)/i,
    /from\s+([a-z][a-z '\-]+?)\s*['']?s?\s+email/i,
    // No "email" in the sentence: "add Rob French to my contacts".
    /\b(?:add|save|put)\s+([a-z][a-z'\-]+(?:\s+[a-z][a-z'\-]+){0,2}?)\s+(?:to|into|in)\s+(?:my\s+|the\s+)?contacts?\b/i,
  ];
  const NOT_NAMES = /^(?:him|her|them|this|that|it|me|us|everyone|everybody|someone|somebody|these|those)$/i;
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1] && m[1].trim().length > 1) {
      // Dictated prompts run on ("John Kelly I want to…"); cut the captured
      // name at the first word that cannot be part of a name.
      const cut = m[1].trim().replace(/\s+/g, ' ').split(/\s+(?:i|i'm|i've|i'd|we|you|he|she|they|it|to|that|which|who|so|but|because|when|as|is|was|has|have|had|please|about|regarding|concerning|dated|sent|last|latest|recent|yesterday|today)\b/i)[0];
      const name = cut && cut.trim();
      if (name && name.length > 1 && !NOT_NAMES.test(name)) return name;
    }
  }
  return null;
}

const wordCount = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const mentionsEmail = (s) => /\bemails?\b/i.test(String(s || ''));

// A short follow-up such as "Try it again with Rob French's details" carries no email wording of its own, so the search
// would never run. If the user asked for an email in one of their last few messages, that message stands in for it.
// Returns the text to search with, and whether it came from an earlier message.
export function emailRequestPrompt(prompt, chatHistory = []) {
  const current = String(prompt || '');
  if (mentionsEmail(current) || extractEmailSenderFromPrompt(current)) return { prompt: current, followUp: false };
  if (wordCount(current) > 18) return { prompt: current, followUp: false };
  const earlier = (Array.isArray(chatHistory) ? chatHistory : [])
    .filter((m) => m && m.role === 'user' && typeof m.content === 'string')
    .slice(-4)
    .reverse()
    .find((m) => extractEmailSenderFromPrompt(m.content));
  return earlier ? { prompt: earlier.content, followUp: true } : { prompt: current, followUp: false };
}
