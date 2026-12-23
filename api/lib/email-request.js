// Working out which emails the user is asking the main chat to find, without an email being linked to the chat.

// Words that show a captured phrase is not a person's name.
const NOT_A_PERSON = new Set((
  'him her them his hers their theirs my your our its the a an this that these those it me us everyone everybody someone somebody ' +
  'details detail info information number numbers contact contacts email emails address details list name names signature'
).split(/\s+/));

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
      // "put his details into the contact list" is not a person called "his details".
      if (name && name.length > 1 && !NOT_NAMES.test(name) && !name.split(/\s+/).some((w) => NOT_A_PERSON.has(w.toLowerCase()))) return name;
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
  // A message is its own email request when it asks about email (or names a sender) AND names someone.
  const asksForPerson = (text) => (mentionsEmail(text) || !!extractEmailSenderFromPrompt(text))
    && (!!extractEmailSenderFromPrompt(text) || candidateNamePairs(text).length > 0);
  if (asksForPerson(current)) return { prompt: current, followUp: false };
  if (wordCount(current) > 25) return { prompt: current, followUp: false };
  const earlier = (Array.isArray(chatHistory) ? chatHistory : [])
    .filter((m) => m && m.role === 'user' && typeof m.content === 'string')
    .slice(-4)
    .reverse()
    .find((m) => asksForPerson(m.content));
  return earlier ? { prompt: earlier.content, followUp: true } : { prompt: current, followUp: false };
}

// Words that are never part of a person's name in a request like "search through my emails and find rob French details".
const NOT_NAME_WORDS = new Set((
  'a an the and or but so if then than that this these those it its is are was were be been being am do does did done have has had having ' +
  'i me my mine we us our you your he him his she her hers they them their theirs who whom whose which what when where why how ' +
  'can could would should will shall may might must please just also again still now try tried trying ' +
  'find finding found search searching searched look looking lookup locate get getting got pull open read show tell give send ' +
  'add adding save put putting enter store extract copy make create new into onto from with without about for of in on at by to up out over through ' +
  'email emails mail mails inbox message messages thread threads correspondence reply replied wrote written sent received ' +
  'contact contacts list lists details detail info information number numbers phone telephone mobile address addresses signature name names ' +
  'company companies firm credentials full any all some every each one two last latest recent newest oldest first previous yesterday today week month ' +
  'ever never already yet back said say says saying mention mentioned tell told ask asked asking again soon later ' +
  'party wall notice notices award project projects chat nora help thanks thank yes no not ok okay'
).split(/\s+/));

// Pairs of neighbouring words that could be a person's name, found anywhere in the message, whatever the wording:
// "search through my emails and find rob French details" gives [rob, french]. Each pair is only ever used as a search
// term against the user's own mailbox, so a pair that is not a name simply finds nothing.
export function candidateNamePairs(prompt, max = 8) {
  const words = String(prompt || '')
    .replace(/['’‘]s\b/g, '')
    .split(/[^A-Za-z'\-]+/)
    .map((w) => w.replace(/^['\-]+|['\-]+$/g, ''))
    .filter(Boolean);
  const pairs = [];
  for (let i = 0; i < words.length - 1; i += 1) {
    const [a, b] = [words[i], words[i + 1]];
    if ([a, b].some((w) => w.length < 3 || NOT_NAME_WORDS.has(w.toLowerCase()))) continue;
    pairs.push([a, b]);
    if (pairs.length >= max) break;
  }
  return pairs;
}
