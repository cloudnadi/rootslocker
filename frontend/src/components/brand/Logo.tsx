/**
 * RootsLocker brand mark — traced from the approved logo (docs/brand/rootslocker-logo-source.png):
 * a gold key forming an "L" (Locker) with a white "R" (Roots) whose stem grows into roots.
 *
 * - tone="dark"  → for dark surfaces (white R, brand gold) — the approved master artwork
 * - tone="light" → for light surfaces (charcoal R, deeper gold for contrast)
 *
 * The logo keeps its own fixed colours (not the site theme tokens) until the new logo is
 * trademarked — see docs/brand.md.
 */
const COLORS = {
  dark: { gold: '#E5B866', ink: '#FFFFFF' },
  light: { gold: '#C99A3E', ink: '#1A1916' },
} as const;

/** Raw mark paths (viewBox 360 220 550 800) — for embedding inside other SVG artwork. */
export function LogoPaths({ tone = 'light' }: { tone?: 'light' | 'dark' }) {
  const { gold, ink } = COLORS[tone];
  return (
    <>
        <path fill={gold} d="M410 230 448 270 410 310 372 270Z"/>
        <path fill={gold} d="M387 329H433V888H895V924H878V1007H839V924H815V975H776V924H387Z"/>
        <path fill={ink} fillRule="evenodd" d="M498 348H670C760 348 822 408 822 488C822 560 770 612 685 628L822 843H760L625 632H550V838L525 848 498 838ZM550 393V585H645C720 585 767 545 767 488C767 430 725 393 670 393Z"/>
        <path fill={ink} d="M498 838 525 848 474 888H445ZM550 838 525 848 578 888H606Z"/>
    </>
  );
}

export function LogoMark({ className = 'h-10 w-auto', tone = 'light', title }: { className?: string; tone?: 'light' | 'dark'; title?: string }) {
  return (
    <svg viewBox="360 220 550 800" className={className} role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} focusable="false">
      {title && <title>{title}</title>}
      <LogoPaths tone={tone} />
    </svg>
  );
}

export function Logo({ className = '', light = false }: { className?: string; light?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <LogoMark tone={light ? 'dark' : 'light'} className="h-11 w-auto" />
      <span className={`text-lg font-extrabold tracking-[0.18em] ${light ? 'text-[#FAF7F0]' : 'text-[#1A1916]'}`}>
        ROOTS<span className={light ? 'text-[#E5B866]' : 'text-[#7A5C27]'}>LOCKER</span>
      </span>
    </span>
  );
}
