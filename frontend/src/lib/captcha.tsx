'use client';

import { useCallback, useEffect, useRef } from 'react';
import { env } from './env';

/**
 * Cloudflare Turnstile bot check for the public forms. With no NEXT_PUBLIC_TURNSTILE_SITE_KEY nothing is rendered
 * and no token is sent (the API only enforces the check once its secret is configured).
 *
 *   const captcha = useCaptcha('contact');        // the widget's action: must match the API route's check
 *   body: { …, captchaToken: captcha.token() }   // render {captcha.element} inside the form
 *   finally { captcha.reset(); }                // a token works once
 */
interface TurnstileApi {
  render(el: HTMLElement, opts: { sitekey: string; action?: string; callback: (token: string) => void; 'expired-callback': () => void; 'error-callback': () => void }): string;
  reset(id?: string): void;
  remove(id?: string): void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<TurnstileApi> | undefined;

function loadTurnstile(): Promise<TurnstileApi> {
  loading ??= new Promise((resolve, reject) => {
    if (window.turnstile) return resolve(window.turnstile);
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile missing')));
    s.onerror = () => {
      loading = undefined;
      reject(new Error('Turnstile failed to load'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/** Widget actions; keep in step with CAPTCHA_ACTIONS in backend/src/integrations/captcha.ts (siteverify returns it). */
export type CaptchaAction = 'contact' | 'quote_request' | 'ship_check';

export function useCaptcha(action: CaptchaAction) {
  const box = useRef<HTMLDivElement>(null);
  const token = useRef<string | undefined>(undefined);
  const widget = useRef<string | undefined>(undefined);
  const siteKey = env.turnstileSiteKey;

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    loadTurnstile()
      .then((ts) => {
        if (cancelled || !box.current) return;
        widget.current = ts.render(box.current, {
          sitekey: siteKey,
          action,
          callback: (v) => { token.current = v; },
          'expired-callback': () => { token.current = undefined; },
          'error-callback': () => { token.current = undefined; },
        });
      })
      .catch(() => undefined); // the API then answers "please complete the verification"
    return () => {
      cancelled = true;
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = undefined;
    };
  }, [siteKey, action]);

  const reset = useCallback(() => {
    token.current = undefined;
    if (widget.current) window.turnstile?.reset(widget.current);
  }, []);

  return {
    element: siteKey ? <div ref={box} data-testid="captcha" className="sm:col-span-2" /> : null,
    token: () => token.current,
    reset,
  };
}
