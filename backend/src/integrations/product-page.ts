import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Reads a shop product page's title and description, so customers can paste a link.
 *
 * Only pages on the configured shop domains are fetched (HTTPS, default port, no credentials),
 * every redirect is re-checked, hosts resolving to private addresses are refused, and the read
 * is capped in time and size. Many shops block automated requests; callers then ask the
 * customer to type the product name.
 */
export interface ProductPageInfo {
  title: string;
  description?: string;
  domain: string;
}

export interface ProductPageReader {
  read(url: string, allowedDomains: readonly string[]): Promise<ProductPageInfo | null>;
}

export function allowedDomainOf(url: URL, allowedDomains: readonly string[]): string | undefined {
  if (url.protocol !== 'https:' || url.port || url.username || url.password || isIP(url.hostname.replace(/^\[|\]$/g, ''))) return undefined;
  const host = url.hostname.toLowerCase();
  return allowedDomains.find((d) => host === d || host.endsWith(`.${d}`));
}

/** Loopback, private, link-local, CGNAT, multicast and reserved ranges (IPv4 and IPv6). */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (isIP(v4) === 4) {
    const [a, b] = v4.split('.').map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  const v6 = ip.toLowerCase();
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80') || v6.startsWith('ff');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
const decode = (s: string) =>
  s
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 31 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();

function meta(html: string, name: string): string | undefined {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const key = /\b(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    if (key !== name) continue;
    const content = /\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i.exec(tag);
    const value = decode(content?.[1] ?? content?.[2] ?? '');
    if (value) return value;
  }
  return undefined;
}

/** Title and description from a page's HTML (Open Graph first, then <title> / meta description). */
export function extractProductInfo(html: string): { title?: string; description?: string } {
  const title = meta(html, 'og:title') ?? decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '');
  const description = meta(html, 'og:description') ?? meta(html, 'description');
  return { title: title ? title.slice(0, 300) : undefined, description: description?.slice(0, 500) };
}

/** Titles that mean the shop showed a block or error page instead of the product. */
const BLOCKED_TITLE = /^(amazon\.in|flipkart\.com|access denied|robot check|captcha|just a moment|attention required|page not found|404|error|sorry)/i;

export class HttpProductPageReader implements ProductPageReader {
  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly resolve: (host: string) => Promise<string[]> = async (host) => (await lookup(host, { all: true })).map((a) => a.address),
    private readonly timeoutMs = 4000,
    private readonly maxBytes = 600_000,
  ) {}

  async read(rawUrl: string, allowedDomains: readonly string[]): Promise<ProductPageInfo | null> {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      return null;
    }
    const signal = AbortSignal.timeout(this.timeoutMs);
    try {
      for (let hop = 0; hop < 4; hop++) {
        const domain = allowedDomainOf(url, allowedDomains);
        if (!domain) return null;
        const addresses = await this.resolve(url.hostname);
        if (!addresses.length || addresses.some(isPrivateAddress)) return null;
        const res = await this.fetchImpl(url, {
          redirect: 'manual',
          signal,
          headers: { accept: 'text/html', 'accept-language': 'en-IN,en;q=0.8', 'user-agent': 'Mozilla/5.0 (compatible; RootsLockerShipCheck/1.0; +https://rootslocker.com)' },
        });
        if (res.status >= 300 && res.status < 400) {
          const next = res.headers.get('location');
          if (!next) return null;
          url = new URL(next, url);
          continue;
        }
        if (!res.ok || !(res.headers.get('content-type') ?? '').includes('text/html') || !res.body) return null;
        const html = await this.readCapped(res.body);
        const info = extractProductInfo(html);
        if (!info.title || info.title.length < 4 || BLOCKED_TITLE.test(info.title)) return null;
        return { title: info.title, description: info.description, domain };
      }
      return null;
    } catch {
      return null;
    }
  }

  private async readCapped(body: ReadableStream<Uint8Array>): Promise<string> {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (size < this.maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
    await reader.cancel().catch(() => undefined);
    return Buffer.concat(chunks).subarray(0, this.maxBytes).toString('utf8');
  }
}

/** Local/E2E stand-in: never touches the network, so tests are deterministic. */
export class OfflineProductPageReader implements ProductPageReader {
  async read(rawUrl: string, allowedDomains: readonly string[]): Promise<ProductPageInfo | null> {
    try {
      const url = new URL(rawUrl);
      const domain = allowedDomainOf(url, allowedDomains);
      // A recognisable slug stands in for the page title; anything else behaves like a blocked page.
      const slug = url.pathname.split('/').find((s) => /[a-z]{3,}-[a-z]{3,}/i.test(s));
      return domain && slug ? { title: decodeURIComponent(slug).replace(/-/g, ' '), domain } : null;
    } catch {
      return null;
    }
  }
}
