/**
 * Editorial illustration: Indian products and a gift box being packed into a parcel for
 * international delivery. Original artwork (no third-party imagery). It deliberately shows
 * no warehouse, fleet or carrier branding. Replace with licensed photography by setting
 * NEXT_PUBLIC_HERO_IMAGE (see lib/site.ts).
 */
export function ParcelIllustration({ title }: { title: string }) {
  return (
    <svg viewBox="0 0 560 460" className="h-auto w-full" role="img" aria-labelledby="parcel-illustration-title">
      <title id="parcel-illustration-title">{title}</title>
      <defs>
        <linearGradient id="pi-kraft" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#D8B98A" />
          <stop offset="1" stopColor="#C29E6C" />
        </linearGradient>
        <linearGradient id="pi-kraft-side" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#B88F5C" />
          <stop offset="1" stopColor="#A47E4E" />
        </linearGradient>
        <linearGradient id="pi-green" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#242F69" />
          <stop offset="1" stopColor="#141C48" />
        </linearGradient>
        <pattern id="pi-paisley" width="28" height="28" patternUnits="userSpaceOnUse">
          <path d="M14 6c5 0 8 4 8 8s-4 8-8 8c3-3 3-7 0-9-2-1-4 0-4 2" fill="none" stroke="#EE7300" strokeWidth="1.2" opacity="0.55" />
        </pattern>
      </defs>

      {/* Table surface */}
      <rect x="0" y="0" width="560" height="460" rx="32" fill="#EEF0F8" />
      <ellipse cx="290" cy="392" rx="240" ry="26" fill="#1A245A" opacity="0.08" />

      {/* Open shipping carton */}
      <g>
        <path d="M150 210 L330 180 L330 380 L150 410 Z" fill="url(#pi-kraft)" />
        <path d="M330 180 L430 205 L430 395 L330 380 Z" fill="url(#pi-kraft-side)" />
        {/* flaps */}
        <path d="M150 210 L330 180 L300 132 L118 160 Z" fill="#E2C79C" />
        <path d="M330 180 L430 205 L470 162 L366 140 Z" fill="#CFAE7D" />
        {/* contents peeking out: tissue + fabric */}
        <path d="M172 206 C 200 170, 250 168, 318 186 L 318 196 L 172 222 Z" fill="#FFFFFF" />
        <path d="M200 196 C 225 160, 270 158, 300 176 L 300 190 L 205 205 Z" fill="#7A2E3A" />
        <path d="M200 196 C 225 160, 270 158, 300 176" fill="none" stroke="#EE7300" strokeWidth="4" />
        {/* tape + label */}
        <path d="M236 196 L262 192 L262 395 L236 399 Z" fill="#E9D9B8" opacity="0.7" />
        <rect x="170" y="300" width="58" height="40" rx="4" fill="#FFFFFF" transform="skewY(-9) translate(0 30)" />
        <path d="M178 330 h40 M178 339 h28 M178 348 h34" stroke="#5B6078" strokeWidth="2" strokeLinecap="round" transform="skewY(-9) translate(0 30)" />
      </g>

      {/* Gift box with orange ribbon */}
      <g>
        <rect x="372" y="260" width="128" height="112" rx="6" fill="url(#pi-green)" />
        <rect x="372" y="260" width="128" height="112" rx="6" fill="url(#pi-paisley)" />
        <rect x="364" y="244" width="144" height="26" rx="5" fill="#1A245A" />
        <rect x="428" y="244" width="16" height="128" fill="#EE7300" />
        <rect x="364" y="252" width="144" height="10" fill="#EE7300" />
        <path d="M436 246 C 410 214, 392 232, 412 244 Z" fill="#FFB066" />
        <path d="M436 246 C 462 214, 480 232, 460 244 Z" fill="#FFB066" />
        <circle cx="436" cy="246" r="7" fill="#B35500" />
      </g>

      {/* Spice jars */}
      <g>
        <rect x="64" y="300" width="56" height="78" rx="12" fill="#FFFFFF" stroke="#E3E6EF" strokeWidth="2" />
        <rect x="64" y="300" width="56" height="18" rx="6" fill="#B35500" />
        <rect x="70" y="330" width="44" height="40" rx="8" fill="#C46A2B" opacity="0.85" />
        <rect x="102" y="326" width="48" height="62" rx="10" fill="#FFFFFF" stroke="#E3E6EF" strokeWidth="2" />
        <rect x="102" y="326" width="48" height="14" rx="5" fill="#1A245A" />
        <rect x="108" y="352" width="36" height="28" rx="6" fill="#D9A62E" opacity="0.85" />
      </g>

      {/* Brass diya */}
      <g>
        <path d="M60 268 C 70 286, 116 286, 126 268 Z" fill="#EE7300" />
        <path d="M93 262 C 86 250, 92 240, 93 232 C 96 242, 102 250, 93 262 Z" fill="#E5B866" />
      </g>

      {/* Destination tag on twine */}
      <g>
        <path d="M430 205 C 470 210, 500 180, 512 150" fill="none" stroke="#5B6078" strokeWidth="2" />
        <g transform="rotate(14 512 120)">
          <rect x="482" y="92" width="62" height="40" rx="6" fill="#FFFFFF" stroke="#EE7300" strokeWidth="2" />
          <circle cx="492" cy="112" r="4" fill="#EEF0F8" stroke="#EE7300" strokeWidth="1.5" />
          <path d="M502 106 h32 M502 116 h22" stroke="#1A245A" strokeWidth="3" strokeLinecap="round" />
        </g>
      </g>

      {/* "Checked & packed" badge */}
      <g>
        <circle cx="120" cy="120" r="44" fill="#1A245A" />
        <circle cx="120" cy="120" r="36" fill="none" stroke="#EE7300" strokeWidth="2" strokeDasharray="4 6" />
        <path d="M102 121 l12 12 l24 -26" fill="none" stroke="#FFFFFF" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );
}
