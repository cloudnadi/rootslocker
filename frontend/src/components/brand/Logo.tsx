/**
 * ROOTSLOCKER mark: a lock whose keyhole grows into roots (ROOT + LOCK).
 * Works at 16px (favicon) up to package stickers; `mono` renders a single-colour version.
 */
export function LogoMark({ className = 'h-9 w-9', mono = false }: { className?: string; mono?: boolean }) {
  const gold = mono ? 'currentColor' : '#CBA65A';
  const body = mono ? 'currentColor' : '#1A1A1A';
  const root = mono ? '#FFFFFF' : '#F3ECDD';
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true" focusable="false">
      <path d="M20 29V21a12 12 0 0 1 24 0v8" fill="none" stroke={gold} strokeWidth="5" strokeLinecap="round" />
      <rect x="10" y="27" width="44" height="33" rx="8" fill={body} />
      <rect x="10" y="27" width="44" height="33" rx="8" fill="none" stroke={gold} strokeWidth="2.5" />
      <circle cx="32" cy="38" r="4.2" fill={gold} />
      <path
        d="M32 41v12M32 46l-6 5M32 46l6 5M32 50l-3.5 4.5M32 50l3.5 4.5M26 51l-3 2M38 51l3 2"
        fill="none"
        stroke={mono ? root : gold}
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Logo({ className = '', light = false }: { className?: string; light?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <LogoMark />
      <span className={`text-lg font-extrabold tracking-[0.18em] ${light ? 'text-ivory-100' : 'text-charcoal-900'}`}>
        ROOTS<span className={light ? 'text-gold-400' : 'text-gold-700'}>LOCKER</span>
      </span>
    </span>
  );
}
