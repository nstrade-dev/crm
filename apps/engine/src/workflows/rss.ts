export interface FeedItem {
  title: string;
  link: string;
  summary: string;
  date: number;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function clean(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, code: string) => {
      if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? m;
      const n = code[1]?.toLowerCase() === 'x' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    })
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tag(block: string, names: string[]): string | undefined {
  for (const name of names) {
    const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
    if (m?.[1]?.trim()) return m[1];
  }
  return undefined;
}

function linkOf(block: string): string {
  const atom = [...block.matchAll(/<link\b([^>]*)\/?>/gi)]
    .map((m) => m[1] ?? '')
    .filter((attrs) => /href=/.test(attrs))
    .sort((a, b) => Number(/rel=["']alternate/.test(b)) - Number(/rel=["']alternate/.test(a)))[0];
  const href = atom?.match(/href=["']([^"']+)["']/)?.[1];
  return clean(href ?? tag(block, ['link', 'guid', 'id']));
}

/** A forgiving reader for RSS 2.0 and Atom feeds: good enough for headlines, not a full XML parser. */
export function parseFeed(xml: string): FeedItem[] {
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) ?? [];
  return blocks
    .map((block) => ({
      title: clean(tag(block, ['title'])),
      link: linkOf(block),
      summary: clean(tag(block, ['description', 'summary', 'content:encoded', 'content'])).slice(0, 2000),
      date: Date.parse(clean(tag(block, ['pubDate', 'published', 'updated', 'dc:date']))) || 0,
    }))
    .filter((item) => item.title && /^https?:\/\//.test(item.link));
}

export async function fetchFeed(url: string): Promise<FeedItem[]> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'feed-reader/1.0', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`);
  return parseFeed(await res.text());
}
