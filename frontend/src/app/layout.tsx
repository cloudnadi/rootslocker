import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/manrope';
import '@fontsource/playfair-display/500.css';
import '@fontsource/playfair-display/600.css';
import './globals.css';
import { LocalModeBanner } from '@/components/layout/LocalModeBanner';
import { env } from '@/lib/env';
import { t } from '@/i18n';

export const metadata: Metadata = {
  metadataBase: new URL(env.siteUrl),
  title: { default: `${t('brand.name')} — ${t('home.heroTitle')}`, template: `%s | ${t('brand.name')}` },
  description: t('home.heroText'),
  applicationName: t('brand.name'),
  manifest: '/manifest.webmanifest',
  icons: { apple: '/apple-touch-icon.png' },
  robots: env.stage === 'production' ? { index: true, follow: true } : { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#1A1916', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-charcoal-900 focus:px-4 focus:py-2 focus:text-ivory-50">
          {t('common.skipToContent')}
        </a>
        <LocalModeBanner />
        {children}
      </body>
    </html>
  );
}
