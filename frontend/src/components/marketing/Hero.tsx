'use client';

import { COUNTRIES } from '@rootslocker/shared';
import { LinkButton } from '@/components/ui';
import { t } from '@/i18n';
import { useCountry } from '@/lib/country';

/** India → ROOTSLOCKER → Your Country, with a destination selector. */
function FlowVisual({ countryName }: { countryName: string }) {
  return (
    <figure className="relative mx-auto w-full max-w-lg">
      <svg viewBox="0 0 480 300" className="w-full" role="img" aria-labelledby="flow-title">
        <title id="flow-title">{`${t('home.flowIndia')} → ${t('home.flowHub')} → ${countryName}`}</title>
        <defs>
          <linearGradient id="route" x1="0" x2="1">
            <stop offset="0" stopColor="#CBA65A" />
            <stop offset="1" stopColor="#E9D6A4" />
          </linearGradient>
        </defs>
        <rect x="0" y="0" width="480" height="300" rx="28" fill="#1A1A1A" />
        <g opacity="0.08" stroke="#F3ECDD">
          {Array.from({ length: 9 }).map((_, i) => (
            <line key={`h${i}`} x1="0" x2="480" y1={i * 36 + 6} y2={i * 36 + 6} />
          ))}
          {Array.from({ length: 14 }).map((_, i) => (
            <line key={`v${i}`} y1="0" y2="300" x1={i * 36 + 6} x2={i * 36 + 6} />
          ))}
        </g>
        <path d="M70 200 C 150 80, 200 80, 240 150 S 360 230, 410 110" fill="none" stroke="url(#route)" strokeWidth="3" strokeDasharray="600" strokeDashoffset="600" className="animate-dash" />
        {[
          { x: 70, y: 200, label: t('home.flowIndia') },
          { x: 240, y: 150, label: t('home.flowHub'), hub: true },
          { x: 410, y: 110, label: countryName, above: true },
        ].map((p) => (
          <g key={p.label}>
            <circle cx={p.x} cy={p.y} r={p.hub ? 26 : 14} fill={p.hub ? '#CBA65A' : '#262626'} stroke="#CBA65A" strokeWidth="2" />
            {p.hub && <path d={`M${p.x - 7} ${p.y - 2}v-5a7 7 0 0 1 14 0v5M${p.x - 10} ${p.y - 2}h20v14h-20z`} fill="none" stroke="#1A1A1A" strokeWidth="2.5" strokeLinejoin="round" />}
            <text x={p.x} y={'above' in p ? p.y - 24 : p.y + (p.hub ? 50 : 36)} textAnchor="middle" fill="#F3ECDD" fontSize="15" fontWeight="700" fontFamily="Manrope Variable, sans-serif">
              {p.label}
            </text>
          </g>
        ))}
      </svg>
      <figcaption className="mt-3 text-center text-sm text-charcoal-600">{t('home.flowCaption')}</figcaption>
    </figure>
  );
}

export function Hero() {
  const { country, setCountry, info } = useCountry();
  return (
    <section className="relative overflow-hidden bg-ivory-100">
      <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 py-16 sm:px-6 lg:grid-cols-2 lg:py-24">
        <div className="animate-fade-up">
          <p className="text-xs font-bold uppercase tracking-[0.25em] text-gold-700">{t('brand.tagline')}</p>
          <h1 className="mt-4 font-serif text-4xl font-semibold leading-tight text-charcoal-950 sm:text-5xl lg:text-6xl">{t('home.heroTitle')}</h1>
          <p className="mt-6 max-w-xl text-lg text-charcoal-700">{t('home.heroText')}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <LinkButton href="/personal-shopper/" variant="primary" className="px-7 py-3 text-base">{t('home.ctaPrimary')}</LinkButton>
            <LinkButton href="/register/" variant="gold" className="px-7 py-3 text-base">{t('home.ctaSecondary')}</LinkButton>
          </div>
          <div className="mt-8 flex max-w-xs items-center gap-3">
            <label htmlFor="hero-country" className="text-sm font-semibold text-charcoal-800">{t('common.selectCountry')}</label>
            <select
              id="hero-country"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="flex-1 rounded-full border border-charcoal-900/20 bg-white px-4 py-2 text-sm"
            >
              {COUNTRIES.filter((c) => c.code !== 'IN').map((c) => (
                <option key={c.code} value={c.code}>{c.name}</option>
              ))}
            </select>
          </div>
        </div>
        <FlowVisual countryName={info.name} />
      </div>
    </section>
  );
}
