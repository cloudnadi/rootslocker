import type { Config } from 'tailwindcss';

/**
 * ROOTSLOCKER design tokens — the single place brand colours are defined.
 * Primary: deep forest green. Accent: muted brass/gold (restrained). Surfaces: warm ivory and
 * soft cream. Text: charcoal. Text on light backgrounds uses gold-700 / brass-700 or darker
 * to keep WCAG AA contrast; brass-400/500 are for decorative use and dark surfaces only.
 */
const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        charcoal: { 950: '#121110', 900: '#1A1916', 800: '#262626', 700: '#3A3A3A', 600: '#525252', 500: '#6B6B6B' },
        // gold-400 is the exact logo gold; text on light backgrounds uses gold-700+ for AA contrast.
        gold: { 50: '#FCF7EC', 100: '#F7EAD0', 200: '#F0D9AB', 300: '#EBC985', 400: '#E5B866', 500: '#C99A3E', 600: '#A67C2E', 700: '#7A5C27', 800: '#5E461E' },
        ivory: { 50: '#FFFDF8', 100: '#FAF7F0', 200: '#F1EBDD', 300: '#E8DDC8' },
        forest: { 50: '#EEF4F1', 100: '#DCE8E2', 200: '#B5CEC3', 300: '#8AAF9F', 600: '#245A4C', 700: '#1D4A3F', 800: '#173F35', 900: '#102F29', 950: '#0B231E' },
        brass: { 100: '#F3ECDC', 300: '#D9C79E', 400: '#C8AE76', 500: '#B79A5B', 600: '#9A7F45', 700: '#6F5A2B' },
        line: '#E5E0D5',
        muted: '#686B65',
        earth: { clay: '#A5634A', sage: '#5F6E52', sand: '#D8C3A5', teak: '#6B4F3A' },
      },
      fontFamily: {
        sans: ['"Manrope Variable"', 'Manrope', 'system-ui', 'sans-serif'],
        serif: ['"Playfair Display"', 'Georgia', 'serif'],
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
