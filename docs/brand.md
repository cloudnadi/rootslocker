# Brand

Colours and type follow the ROOTSLOCKER brand sheet. The tokens live in one place,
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

## Logo — unchanged for now

The new logo (wordmark plus "R" mark with an orange dot) is waiting for trademark registration.
Until then the site keeps the **current** gold key / "R" logo exactly as it is:

- `frontend/src/components/brand/Logo.tsx` uses fixed colours, not theme tokens, so theme
  changes do not alter it.
- `frontend/public/logo-mark.svg`, the app icons, `og-image.png` and `public/brand/*` are untouched.

Swap in the new logo only after the trademark is granted.
