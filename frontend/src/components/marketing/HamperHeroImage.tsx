'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import { t } from '@/i18n';

/**
 * Seasonal campaign images, shown only inside their dates (inclusive, YYYY-MM-DD). Outside every window
 * the season-neutral image is shown, so a festival picture never outstays the festival.
 */
const CAMPAIGNS = [
  { from: '2026-10-01', to: '2026-11-08', src: '/campaigns/diwali-2026-hamper.jpg', alt: 'gifts.campaignAlt' },
] as const;
const NEUTRAL = { src: '/campaigns/hamper-everyday.svg', alt: 'gifts.neutralAlt' };

const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in the visitor's own time zone

export function HamperHeroImage() {
  // The first render is the neutral image (also what the static page contains); a live campaign replaces it after load.
  const [pick, setPick] = useState<{ src: string; alt: string }>(NEUTRAL);
  useEffect(() => {
    const d = today();
    const live = CAMPAIGNS.find((c) => d >= c.from && d <= c.to);
    if (live) setPick(live);
  }, []);
  return <Image src={pick.src} alt={t(pick.alt)} width={1086} height={1448} priority unoptimized={pick.src.endsWith('.svg')} className="h-auto w-full" />;
}
