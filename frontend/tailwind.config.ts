import type { Config } from 'tailwindcss';

/**
 * ROOTSLOCKER design tokens: charcoal + antique gold + warm ivory, with muted earth accents.
 * Text on light backgrounds uses gold-700+ to keep WCAG AA contrast.
 */
const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        charcoal: { 950: '#101010', 900: '#1A1A1A', 800: '#262626', 700: '#3A3A3A', 600: '#525252', 500: '#6B6B6B' },
        gold: { 50: '#FBF6E9', 100: '#F4E8C8', 200: '#E9D6A4', 300: '#DCC07F', 400: '#CBA65A', 500: '#B8913F', 600: '#9A7632', 700: '#7A5C27', 800: '#5E461E' },
        ivory: { 50: '#FFFDF8', 100: '#FAF6EE', 200: '#F3ECDD', 300: '#E8DDC8' },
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
