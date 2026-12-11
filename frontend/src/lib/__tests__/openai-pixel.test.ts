import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { isOpenAiPixelId, openAiPixelLoader } from '@/components/layout/OpenAiPixel';
import { policyFor } from '../../../scripts/csp-lib.mjs';

const ID = 'GHogzFSPF4WNAEqHaFRJTW';

/** Runs the loader in a bare window at `path` with the browser in `timeZone`, and returns the queued calls and loaded scripts. */
function run(path: string, timeZone: string, { debug = true, gpc = false } = {}) {
  const inserted: { async?: number; src?: string }[] = [];
  const window: Record<string, unknown> = { location: { pathname: path }, navigator: { globalPrivacyControl: gpc } };
  const first = { parentNode: { insertBefore: (s: { async?: number; src?: string }) => inserted.push(s) } };
  const document = { createElement: () => ({}), getElementsByTagName: () => [first], head: { appendChild: () => {} } };
  const Intl = { DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone }) }) };
  runInNewContext(openAiPixelLoader(ID, debug), { window, document, Intl });
  const oaiq = window.oaiq as { q: ArrayLike<unknown>[] } | undefined;
  return { calls: (oaiq?.q ?? []).map((a) => Array.from(a)), inserted };
}

describe('OpenAI (ChatGPT ads) Pixel loader', () => {
  it('queues init with the pixel id and debug flag and loads the SDK, as in the snippet', () => {
    const { calls, inserted } = run('/shipping-calculator/', 'Asia/Kolkata');
    expect(calls).toEqual([['init', { pixelId: ID, debug: true }]]);
    expect(inserted).toEqual([{ async: 1, src: 'https://bzrcdn.openai.com/sdk/oaiq.min.js' }]);
    expect(run('/', 'America/New_York', { debug: false }).calls).toEqual([['init', { pixelId: ID, debug: false }]]);
  });

  it('denies consent before init for European time zones and Global Privacy Control', () => {
    for (const tz of ['Europe/London', 'Europe/Berlin', 'Europe/Zurich', 'Atlantic/Reykjavik', 'Asia/Nicosia', 'Atlantic/Canary']) {
      expect(run('/', tz).calls).toEqual([['consent', false], ['init', { pixelId: ID, debug: true }]]);
    }
    expect(run('/', 'Asia/Dubai', { gpc: true }).calls[0]).toEqual(['consent', false]);
    for (const tz of ['Asia/Kolkata', 'Asia/Dubai', 'America/New_York', 'Australia/Sydney', '']) expect(run('/', tz).calls).toHaveLength(1);
  });

  it('does nothing on staff (/admin/) pages', () => {
    expect(run('/admin/payments/', 'Asia/Kolkata')).toEqual({ calls: [], inserted: [] });
  });

  it('accepts only a pixel id, so nothing else can be injected into the script', () => {
    expect(isOpenAiPixelId(ID)).toBe(true);
    for (const bad of ['', 'short', '"});alert(1);//aaaaaaaaaaa', 'GHogzFSP-F4WNAEqHaFRJTW']) {
      expect(isOpenAiPixelId(bad)).toBe(false);
      expect(() => openAiPixelLoader(bad, true)).toThrow();
    }
  });

  it("is an inline script the page's CSP lists by hash, and OpenAI's hosts are allowed in the header", () => {
    const html = `<html><head></head><body><script id="openai-pixel-loader">${openAiPixelLoader(ID, true)}</script></body></html>`;
    expect(policyFor(html)).toContain('https://bzrcdn.openai.com');
    expect(policyFor(html)).toMatch(/'sha256-[A-Za-z0-9+/=]+'/);
    const tf = readFileSync(resolve(__dirname, '../../../../infrastructure/modules/cdn/main.tf'), 'utf8');
    const connect = /"connect-src ([^"]+)"/.exec(tf)?.[1] ?? '';
    expect(connect).toContain('https://bzr.openai.com');
    expect(connect).toContain('https://bzrcdn.openai.com');
    expect(/"img-src ([^"]+)"/.exec(tf)?.[1]).toContain('https://bzr.openai.com');
  });
});
