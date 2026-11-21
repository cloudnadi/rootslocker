'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Fixed and sticky things at the bottom of the screen (the phone tab bar, the "Ship N items" bar, the WhatsApp
 * button) must stack, never overlap. Each one publishes its own height as a CSS variable on <html> and the others
 * position themselves from the variables (see `.rl-above-tabbar` and `.rl-fab` in globals.css), so no page needs to
 * know about any other.
 *
 *   --rl-tabbar   height of the phone tab bar (0 when it is not shown, e.g. on desktop)
 *   --rl-selbar   height of the selection bar plus the gap above it (0 when there is none)
 */
export function usePublishHeight(ref: RefObject<HTMLElement | null>, variable: '--rl-tabbar' | '--rl-selbar', gapPx = 0, bodyClass?: string) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const publish = () => {
      const height = Math.ceil(el.getBoundingClientRect().height);
      root.style.setProperty(variable, `${height > 0 ? height + gapPx : 0}px`); // 0 while hidden (e.g. the tab bar on desktop)
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(el);
    if (bodyClass) document.body.classList.add(bodyClass);
    return () => {
      observer.disconnect();
      root.style.removeProperty(variable);
      if (bodyClass) document.body.classList.remove(bodyClass);
    };
  }, [ref, variable, gapPx, bodyClass]);
}
