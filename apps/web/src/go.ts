// The public side of a tracking link (/l/<name>). It records the click, fires the Meta Pixel, then opens Telegram.
// Visitors are not signed in, so this talks to the database only through the open_link function.

interface Target { target: 'business' | 'bot'; username: string | null; message: string; pixel_id: string; event: string }

declare global {
  interface Window { fbq?: ((...args: unknown[]) => void) & { queue?: unknown[]; loaded?: boolean; version?: string; push?: unknown; callMethod?: (...a: unknown[]) => void } }
}

const PIXEL_WAIT_MS = 1_200;
const COOKIE_DAYS = 90;

function readCookie(name: string): string | null {
  return document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;
}
function writeCookie(name: string, value: string) {
  document.cookie = `${name}=${value}; max-age=${COOKIE_DAYS * 86_400}; path=/; SameSite=Lax`;
}

// crypto.randomUUID needs https; the trial server may run on plain http.
function uuid(): string {
  if (crypto.randomUUID) try { return crypto.randomUUID(); } catch { /* not a secure page */ }
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function show(html: string) {
  document.getElementById('root')!.innerHTML =
    `<div style="height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;font:15px system-ui,sans-serif;color:#9a9a9a;text-align:center;padding:16px">${html}</div>`;
}

/** Meta's standard Pixel loader, then one event carrying the same id the server sends, so Meta counts it once. */
function firePixel(pixelId: string, event: string, eventId: string): Promise<void> {
  return new Promise((resolve) => {
    const fbq = function (...args: unknown[]) {
      if (fbq.callMethod) fbq.callMethod(...args);
      else fbq.queue!.push(args);
    } as NonNullable<Window['fbq']>;
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = '2.0';
    fbq.queue = [];
    window.fbq = fbq;
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    // Give the Pixel a moment to send its request before the page is left; never hold the visitor for long.
    script.onload = () => setTimeout(resolve, 400);
    script.onerror = () => resolve();
    document.head.appendChild(script);
    setTimeout(resolve, PIXEL_WAIT_MS);
    fbq('init', pixelId);
    fbq('track', 'PageView');
    fbq('track', event, {}, { eventID: eventId });
  });
}

export async function go(slug: string) {
  show('Opening Telegram…');
  const params = new URLSearchParams(location.search);
  const now = Date.now();
  const fbclid = params.get('fbclid');
  // Keep Meta's browser ids if this visitor already has them; otherwise make them the way the Pixel does.
  let fbp = readCookie('_fbp') ?? `fb.1.${now}.${Math.floor(Math.random() * 1e10)}`;
  let fbc = readCookie('_fbc') ?? params.get('fbc');
  if (fbclid && !fbc?.endsWith(fbclid)) fbc = `fb.1.${now}.${fbclid}`;
  const utm = Object.fromEntries([...params].filter(([k]) => k.startsWith('utm_')));
  const click = uuid();

  let target: Target | null = null;
  try {
    const url = import.meta.env.VITE_SUPABASE_URL as string;
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
    const res = await fetch(`${url}/rest/v1/rpc/open_link`, {
      method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ p_click: click, p_slug: slug, p_page: location.href, p_referrer: document.referrer, p_fbc: fbc, p_fbp: fbp, p_utm: utm }),
    });
    if (res.ok) target = (await res.json()) as Target | null;
  } catch { /* shown below */ }

  const username = target?.username?.replace(/^@/, '');
  if (!target || !username) return show('This link is not active.');

  const telegram = target.target === 'bot'
    ? `https://t.me/${username}?start=c${click.replace(/-/g, '')}`
    : `https://t.me/${username}${target.message ? `?text=${encodeURIComponent(target.message)}` : ''}`;

  if (target.pixel_id && target.event) {
    writeCookie('_fbp', fbp);
    if (fbc) writeCookie('_fbc', fbc);
    await firePixel(target.pixel_id, target.event, click);
  }
  show(`Opening Telegram…<a href="${telegram}" style="color:inherit;text-decoration:underline">Tap here if nothing happens</a>`);
  location.replace(telegram);
}
