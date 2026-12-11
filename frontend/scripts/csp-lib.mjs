// Content-Security-Policy for the static export: per-page script hashes.
//
// Next.js hydrates a static export with inline <script> tags (a few fixed ones plus one carrying each page's data), so the
// site cannot use a plain `script-src 'self'`. CloudFront can only send one header for every page, and about a hundred hashes
// do not fit in it, so each page carries its own policy in a <meta http-equiv="Content-Security-Policy"> tag listing exactly the
// inline scripts that page contains. A browser applies the page's policy together with the CloudFront header's (a script must
// pass both), so an inline script that is not in the page's list - for example one injected through an XSS hole - is blocked
// even though the header still says 'unsafe-inline'. Everything else (styles, images, connections, frames) stays in the header.
import { createHash } from 'node:crypto';

// Keep in step with `script-src` in infrastructure/modules/cdn/main.tf (a unit test compares them).
// Google Tag Manager: the container (gtm.js) and the Google Analytics tag it loads (gtag/js) come from www.googletagmanager.com.
// OpenAI (ChatGPT ads) Pixel: the SDK (oaiq.min.js) comes from bzrcdn.openai.com.
export const SCRIPT_SRC_HOSTS = [
  'https://checkout.razorpay.com',
  'https://challenges.cloudflare.com',
  'https://www.googletagmanager.com',
  'https://bzrcdn.openai.com',
];

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

/** sha256 CSP source for one inline script body. */
export function hashOf(body) {
  return `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`;
}

/** The inline scripts a browser would execute: no `src`, and a JavaScript type (JSON-LD and other data blocks are not run). */
export function inlineScriptHashes(html) {
  const hashes = new Set();
  for (const m of html.matchAll(SCRIPT)) {
    const attrs = m[1];
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]*)/i.exec(attrs)?.[1]?.toLowerCase();
    if (type && type !== 'text/javascript' && type !== 'module') continue;
    hashes.add(hashOf(m[2]));
  }
  return [...hashes];
}

export function policyFor(html) {
  return ["script-src 'self'", ...inlineScriptHashes(html), ...SCRIPT_SRC_HOSTS].join(' ');
}

const META = /<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/i;

/** Returns the page with its CSP meta tag (replacing an earlier one), placed first in <head> so it applies before any script. */
export function withCspMeta(html) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policyFor(html.replace(META, ''))}"/>`;
  const cleaned = html.replace(META, '');
  const head = /<head\b[^>]*>/i.exec(cleaned);
  if (!head) throw new Error('page has no <head>');
  const at = head.index + head[0].length;
  return cleaned.slice(0, at) + meta + cleaned.slice(at);
}
