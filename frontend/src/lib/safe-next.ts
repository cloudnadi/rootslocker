/**
 * Safe post-login redirect: only a path on this site is honoured (BUG-019). Browsers read a backslash as a slash and
 * drop tabs and new lines, so "/\\evil.example" or "/<tab>/evil.example" would leave the site: any backslash or control
 * character is refused, and the result must resolve to this origin.
 */
export function safeNext(next: string | null, fallback: string) {
  if (!next || !next.startsWith('/') || next.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(next)) return fallback;
  try {
    const base = 'https://same-origin.invalid';
    const url = new URL(next, base);
    return url.origin === base ? `${url.pathname}${url.search}${url.hash}` : fallback;
  } catch {
    return fallback;
  }
}
