import type { Config } from 'tailwindcss';

/**
 * RootsLocker design tokens — the single place brand colours are defined (brand sheet, docs/brand.md).
 * Primary: navy #1A245A (navy-800). Secondary: white. Accent: orange #EE7300 (accent-400).
 * Contrast: accent-400 is for dark (navy) surfaces, fills and decoration only — text in orange on
 * light backgrounds uses accent-600 or darker for WCAG AA. Navy text on an accent-400 fill passes AA.
 * The logo keeps its own fixed colours (components/brand/Logo.tsx) until the new logo is trademarked.
 */
const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        charcoal: { 950: '#0F1221', 900: '#181B2E', 800: '#262A3F', 700: '#3A3E54', 600: '#50546B', 500: '#686C82' },
        navy: { 50: '#EEF0F8', 100: '#DDE1F0', 200: '#B9C0DE', 300: '#8E98C6', 400: '#5F6BA6', 500: '#3D4A8A', 600: '#2E3A78', 700: '#242F69', 800: '#1A245A', 900: '#141C48', 950: '#0D1333' },
        accent: { 50: '#FFF5EB', 100: '#FFE8D1', 200: '#FFD0A3', 300: '#FFB066', 400: '#EE7300', 500: '#D46600', 600: '#B35500', 700: '#924500', 800: '#703500' },
        // Light surfaces: white is the brand secondary; mist tints separate sections and panels.
        mist: { 50: '#FFFFFF', 100: '#F5F6FA', 200: '#EBEDF5', 300: '#DADEEA' },
        line: '#E3E6EF',
        muted: '#5B6078',
        earth: { clay: '#A5634A', sage: '#5F6E52', sand: '#D8C3A5', teak: '#6B4F3A' },
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'],
        display: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(16,16,16,0.04), 0 8px 24px -12px rgba(16,16,16,0.12)',
      },
      keyframes: {
        'fade-up': { '0%': { opacity: '0', transform: 'translateY(8px)' }, '100%': { opacity: '1', transform: 'translateY(0)' } },
        dash: { to: { strokeDashoffset: '0' } },
      },
      animation: {
        'fade-up': 'fade-up 0.6s ease-out both',
        dash: 'dash 2.5s ease-out forwards',
      },
    },
  },
  plugins: [],
};

export default config;
