// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { trackOpenAiLead, trackSignupConversion } from '@/lib/analytics';

const g = globalThis as unknown as { window?: Record<string, unknown> };
afterEach(() => { delete g.window; });

describe('sign-up conversion', () => {
  it('sends the Google sign-up event and the OpenAI Pixel lead_created event', () => {
    const calls: unknown[][] = [];
    g.window = { oaiq: (...a: unknown[]) => calls.push(a) };
    trackSignupConversion();
    expect(Array.from((g.window.dataLayer as ArrayLike<unknown>[])[0])).toEqual(['event', 'conversion_event_signup', {}]);
    expect(calls).toEqual([['measure', 'lead_created', { type: 'customer_action' }]]);
  });

  it('is a no-op for OpenAI where the Pixel did not load, and never throws', () => {
    g.window = {};
    expect(() => trackOpenAiLead()).not.toThrow();
    g.window = { oaiq: () => { throw new Error('sdk'); } };
    expect(() => trackSignupConversion()).not.toThrow();
  });
});
