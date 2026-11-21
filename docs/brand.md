# Brand

Colours and type follow the RootsLocker brand sheet. The tokens live in one place,
`frontend/tailwind.config.ts`.

| Role | Value | Token |
| --- | --- | --- |
| Primary | `#1A245A` navy | `navy-800` (scale `navy-50` … `navy-950`) |
| Secondary | `#FFFFFF` white | `mist-50`; `mist-100`–`300` are light tints for sections and panels |
| Accent | `#EE7300` orange | `accent-400` (scale `accent-50` … `accent-800`) |
| Font | Inter (Regular, Medium, Semi Bold, Bold) | `font-sans`; headings use `font-display` (also Inter) |

## Contrast rules (WCAG AA)

- Orange `accent-400` on white is only 3:1. Use it for fills, icons and decoration, or on navy
  surfaces (4.9:1). Orange **text** on light backgrounds uses `accent-600` or darker.
- Navy text on an orange fill passes AA. That is the `accent` button variant.
- Body text is `charcoal-900` and secondary text is `muted`, both AA on white and `mist-100`.

## Logo

The logo is the "R" key mark with an orange dot, plus the ROOTSLOCKER wordmark and the tagline "From Indian Roots to Your Doorstep". The master artwork is `frontend/public/brand/rootslocker-logo.svg`.

- `frontend/src/components/brand/Logo.tsx` draws the mark and wordmark from `logo-paths.ts`, which is generated from the master SVG (navy `#1A245A`, orange `#EE7300`; white on dark surfaces).
- Favicon: `frontend/src/app/icon.svg` (the mark) and `frontend/public/favicon.ico` (16, 32 and 48 px).
- App icons and social image: `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `og-image.png` in `frontend/public`; `logo-mark.svg` is used by the web manifest and the structured data.
- Mark-only SVGs for print and social media: `frontend/public/brand/rootslocker-mark.svg` (navy) and `rootslocker-mark-white.svg`.
- The earlier gold key logo (`docs/brand/rootslocker-logo-source.png`) is retired. Check the trademark position before using the new logo on printed material.
