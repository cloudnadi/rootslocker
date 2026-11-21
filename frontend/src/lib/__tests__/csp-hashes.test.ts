import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCRIPT_SRC_HOSTS, hashOf, inlineScriptHashes, policyFor, withCspMeta } from '../../../scripts/csp-lib.mjs';

const page = (scripts: string) => `<!DOCTYPE html><html><head><meta charSet="utf-8"/>${scripts}</head><body></body></html>`;

describe('script-hash CSP for the static export', () => {
  it('hashes inline scripts, not external ones or data blocks', () => {
    const html = page(
      '<script src="/a.js" async=""></script><script>self.x=1</script><script type="application/ld+json">{"a":1}</script><script type="module">import("/m.js")</script>',
    );
    expect(inlineScriptHashes(html)).toEqual([hashOf('self.x=1'), hashOf('import("/m.js")')]);
  });

  it('produces the browser-compatible sha256 base64 form', () => {
    // echo -n 'abc' | openssl dgst -sha256 -binary | base64
    expect(hashOf('abc')).toBe("'sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0='");
  });

  it('puts the policy meta first in <head>, once, and never allows unsafe-inline', () => {
    const html = page('<script>self.x=1</script>');
    const out = withCspMeta(html);
    expect(out).toContain('<head><meta http-equiv="Content-Security-Policy"');
    expect(out.match(/http-equiv="Content-Security-Policy"/g)).toHaveLength(1);
    expect(withCspMeta(out)).toBe(out); // idempotent
    expect(policyFor(html)).not.toContain('unsafe-inline');
    expect(policyFor(html)).toContain(hashOf('self.x=1'));
  });

  it('changes the policy when a script changes (so a stale hash can never allow new code)', () => {
    expect(policyFor(page('<script>a()</script>'))).not.toBe(policyFor(page('<script>b()</script>')));
  });

  it("allows exactly the script hosts that the CloudFront header's script-src allows", () => {
    const tf = readFileSync(resolve(__dirname, '../../../../infrastructure/modules/cdn/main.tf'), 'utf8');
    const header = /"script-src ([^"]+)"/.exec(tf)?.[1] ?? '';
    const hosts = header.split(/\s+/).filter((s) => s.startsWith('https://'));
    expect(SCRIPT_SRC_HOSTS.slice().sort()).toEqual(hosts.sort());
  });
});
