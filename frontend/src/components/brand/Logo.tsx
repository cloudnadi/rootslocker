import { LOGO_DOT_PATH, LOGO_GRAY, LOGO_KEY_PATH, LOGO_MARK_BOX, LOGO_NAVY, LOGO_ORANGE, LOGO_TAGLINE_PATH, LOGO_WORDMARK_BOX, LOGO_WORDMARK_PATH } from './logo-paths';

/**
 * RootsLocker logo: the "R" key mark with an orange dot, and the ROOTSLOCKER wordmark. The artwork is the
 * approved master file in public/brand/rootslocker-logo.svg.
 *
 * - tone="light" → for light surfaces (navy mark and wordmark)
 * - tone="dark"  → for dark surfaces (white mark and wordmark; the orange dot stays orange)
 */
const INK = { light: LOGO_NAVY, dark: '#FFFFFF' } as const;

/** Raw mark paths (viewBox 0 0 276 315) for embedding inside other SVG artwork. */
export function LogoPaths({ tone = 'light' }: { tone?: 'light' | 'dark' }) {
  return (
    <>
      <path d={LOGO_KEY_PATH} fill={INK[tone]} />
      <path d={LOGO_DOT_PATH} fill={LOGO_ORANGE} />
    </>
  );
}

export function LogoMark({ className = 'h-10 w-auto', tone = 'light', title }: { className?: string; tone?: 'light' | 'dark'; title?: string }) {
  return (
    <svg viewBox={LOGO_MARK_BOX} className={className} role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} focusable="false">
      {title && <title>{title}</title>}
      <LogoPaths tone={tone} />
    </svg>
  );
}

export function LogoWordmark({ className = 'h-[18px] w-auto', tone = 'light' }: { className?: string; tone?: 'light' | 'dark' }) {
  return (
    <svg viewBox={LOGO_WORDMARK_BOX} className={className} aria-hidden="true" focusable="false">
      <path d={LOGO_WORDMARK_PATH} fill={INK[tone]} />
    </svg>
  );
}

/** Mark and wordmark side by side. Pass `light` on dark surfaces such as the footer. */
export function Logo({ className = '', light = false }: { className?: string; light?: boolean }) {
  const tone = light ? 'dark' : 'light';
  return (
    <span className={`inline-flex items-center gap-3 ${className}`}>
      <LogoMark tone={tone} className="h-10 w-auto" />
      <LogoWordmark tone={tone} className="h-[17px] w-auto" />
      <span className="sr-only">RootsLocker</span>
    </span>
  );
}

/**
 * The complete approved logo (public/brand/rootslocker-logo.svg): mark, ROOTSLOCKER wordmark and the tagline
 * "From India to Your Doorstep". The tagline is small, so give it enough height (about 56px or more).
 */
export function LogoFull({ className = 'h-14 w-auto', tone = 'light' }: { className?: string; tone?: 'light' | 'dark' }) {
  return (
    <svg viewBox="0 0 938 315" className={className} role="img" aria-label="RootsLocker: From India to Your Doorstep" focusable="false">
      <LogoPaths tone={tone} />
      <path d={LOGO_WORDMARK_PATH} fill={INK[tone]} />
      <path d={LOGO_TAGLINE_PATH} fill={LOGO_GRAY} />
    </svg>
  );
}
