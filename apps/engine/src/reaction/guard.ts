// Security's decisions, kept free of Telegram so they can be tested on their own: does a person or a message break a rule?

export interface RuleRow {
  id: string;
  kind: 'name' | 'word';
  pattern: string;
  action: 'delete' | 'kick' | 'ban';
  enabled: boolean;
}

export interface Suspect {
  name: string;          // first + last name, or a channel's title
  username: string | null;
  text: string | null;   // message text or caption; null for a join
}

// Letters from other alphabets that look like Latin ones. Scammers use them to copy an admin's name ("NS Trаde" with a Cyrillic а).
const LOOKALIKE: Record<string, string> = {
  а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', і: 'i', ї: 'i', ј: 'j', ѕ: 's', һ: 'h', ԁ: 'd', ԛ: 'q', ԝ: 'w',
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', γ: 'y', μ: 'u', ω: 'w',
  ı: 'i', ł: 'l', ø: 'o', đ: 'd', ß: 'ss', æ: 'ae', œ: 'oe',
}
// Numbers and signs used as letters, for names only ("Adm1n" → "admin"). Not used for message text, where numbers are normal.
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i', '|': 'i' }

/** Lowercase, accents off, look-alike letters turned into plain Latin, invisible characters removed. */
export function plain(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')              // accents
    .replace(/[\u200b-\u200f\u2060-\u2064\ufeff\u00ad]/g, '') // invisible characters
    .toLowerCase()
    .replace(/./gu, (ch) => LOOKALIKE[ch] ?? ch);
}

/** Only letters and numbers, with number-letters turned into letters: "N.S Trade-Adm1n" → "nstradeadmin". */
function squash(value: string): string {
  return plain(value).replace(/./g, (ch) => LEET[ch] ?? ch).replace(/[^a-z0-9]/g, '');
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Does the person's name or username contain the pattern, however it's spaced, dotted or disguised? */
export function nameMatches(pattern: string, who: Pick<Suspect, 'name' | 'username'>): boolean {
  const needle = squash(pattern);
  if (!needle) return false;
  return squash(who.name).includes(needle) || squash(who.username ?? '').includes(needle);
}

/**
 * Does the text contain the pattern? Plain words and phrases match as whole words ("scam" does not hit "scampi");
 * anything with a dot or slash (a link like "t.me/" or "bit.ly") matches anywhere.
 */
export function textMatches(pattern: string, text: string): boolean {
  const needle = plain(pattern).trim();
  if (!needle) return false;
  const hay = plain(text);
  if (/[./:]/.test(needle)) return hay.includes(needle);
  const words = needle.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(escape);
  if (!words.length) return hay.includes(needle);
  return new RegExp(`(^|[^\\p{L}\\p{N}])${words.join('[^\\p{L}\\p{N}]+')}(?=$|[^\\p{L}\\p{N}])`, 'u').test(hay);
}

const WEIGHT = { ban: 3, kick: 2, delete: 1 } as const;

/** The rule this person or message breaks. When several match, the strongest action wins (ban > kick > delete). */
export function findRule(rules: RuleRow[], who: Suspect): RuleRow | null {
  let hit: RuleRow | null = null;
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const broken = rule.kind === 'name' ? nameMatches(rule.pattern, who) : who.text !== null && textMatches(rule.pattern, who.text);
    if (broken && (!hit || WEIGHT[rule.action] > WEIGHT[hit.action])) hit = rule;
  }
  return hit;
}

/** The message the team receives. Plain text, so nothing in it can break Telegram's formatting. */
export function reportText(r: {
  chat: string; who: Suspect & { id: string | null }; rule: RuleRow; done: string[]; failed: string[]; joined: boolean;
}): string {
  const DONE: Record<string, string> = { deleted: 'Message deleted', kicked: 'Kicked', banned: 'Banned' };
  const person = [r.who.name || 'No name', r.who.username ? `@${r.who.username}` : '', r.who.id ? `ID ${r.who.id}` : ''].filter(Boolean).join(' · ');
  const lines = [
    `🛡 Security · ${r.chat}`,
    r.done.length ? r.done.map((d) => DONE[d] ?? d).join(' · ') : 'Nothing could be done',
    `User: ${person}`,
    `Rule: ${r.rule.kind === 'name' ? 'name contains' : 'message contains'} "${r.rule.pattern}"`,
  ];
  if (r.joined) lines.push('When: joining the group');
  else if (r.who.text) lines.push(`Message: ${r.who.text.length > 300 ? `${r.who.text.slice(0, 299)}…` : r.who.text}`);
  if (r.failed.length) lines.push(`Could not: ${r.failed.join('; ')}`);
  return lines.join('\n');
}
