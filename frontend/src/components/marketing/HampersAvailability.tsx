'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { LinkButton } from '@/components/ui';
import { t } from '@/i18n';
import type { PublicProduct } from '@/lib/products';

interface Availability { hasHampers: boolean; setCount: (count: number | undefined) => void }
const Ctx = createContext<Availability>({ hasHampers: true, setCount: () => {} });

/**
 * Whether ready-made hampers exist. Starts from the build-time catalogue snapshot and follows the live list once it
 * has loaded, so "Send as a gift" is not offered while there is nothing to send (the custom-hamper form is shown instead).
 */
export function HampersAvailability({ catalog, children }: { catalog: PublicProduct[]; children: ReactNode }) {
  const [count, setCount] = useState<number | undefined>(undefined);
  const hasHampers = count === undefined ? catalog.some((p) => p.kind === 'HAMPER') : count > 0;
  const value = useMemo(() => ({ hasHampers, setCount }), [hasHampers]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useHampers = () => useContext(Ctx);

/** The hero "Send as a gift" button: hidden until ready-made hampers exist. */
export function SendAsGiftButton() {
  const { hasHampers } = useHampers();
  if (!hasHampers) return null;
  return <div className="mt-8"><LinkButton href="/account/gifts/new/" className="px-7 py-3 text-base">{t('gifts.sendAsGift')}</LinkButton></div>;
}

/** Shows `ready` while ready-made hampers exist and `custom` (the request-a-hamper flow) while there are none. */
export function WhenHampers({ ready, custom }: { ready: ReactNode; custom: ReactNode }) {
  const { hasHampers } = useHampers();
  return <>{hasHampers ? ready : custom}</>;
}
