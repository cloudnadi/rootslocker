'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { LinkButton } from '@/components/ui';
import { t } from '@/i18n';
import type { PublicProduct } from '@/lib/products';

interface Availability {
  hasHampers: boolean;
  setCount: (count: number | undefined) => void;
  /** The hampers that can be chosen (the live list once loaded, else the build snapshot). */
  hampers: PublicProduct[];
  setHampers: (items: PublicProduct[]) => void;
  /** Slug of the hamper chosen on a card ('' = a custom hamper). */
  selected: string;
  choose: (slug: string) => void;
}
const Ctx = createContext<Availability>({ hasHampers: true, setCount: () => {}, hampers: [], setHampers: () => {}, selected: '', choose: () => {} });

/**
 * Whether ready-made hampers exist, which ones, and which one the visitor chose. Starts from the build-time catalogue
 * snapshot and follows the live list once it has loaded, so "Send as a gift" is not offered while there is nothing to
 * send (the request form is always there; it offers a custom hamper when there is no ready-made one).
 */
export function HampersAvailability({ catalog, children }: { catalog: PublicProduct[]; children: ReactNode }) {
  const [count, setCount] = useState<number | undefined>(undefined);
  const [hampers, setHampersState] = useState<PublicProduct[]>(() => catalog.filter((p) => p.kind === 'HAMPER'));
  const [selected, setSelected] = useState('');
  const hasHampers = count === undefined ? catalog.some((p) => p.kind === 'HAMPER') : count > 0;
  const setHampers = useCallback((items: PublicProduct[]) => setHampersState(items), []);
  const choose = useCallback((slug: string) => setSelected(slug), []);
  const value = useMemo(() => ({ hasHampers, setCount, hampers, setHampers, selected, choose }), [hasHampers, hampers, setHampers, selected, choose]);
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
