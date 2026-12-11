import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/inter';
import './globals.css';
import { GoogleTagManager } from '@/components/layout/GoogleTagManager';
import { OpenAiPixel } from '@/components/layout/OpenAiPixel';
import { LocalModeBanner } from '@/components/layout/LocalModeBanner';
import { WhatsAppButton } from '@/components/layout/WhatsAppButton';
import { env } from '@/lib/env';
import { t } from '@/i18n';

export const metadata: Metadata = {
  metadataBase: new URL(env.siteUrl),
  title: { default: `${t('brand.name')} — ${t('home.heroTitle')}`, template: `%s | ${t('brand.name')}` },
  description: t('home.heroText'),
  applicationName: t('brand.name'),
  manifest: '/manifest.webmanifest',
  // Listed explicitly: setting `icons` here replaces the automatic link to app/icon.svg.
  icons: { icon: [{ url: '/favicon.ico', sizes: '48x48' }, { url: '/icon.svg', type: 'image/svg+xml', sizes: 'any' }], apple: '/apple-touch-icon.png' },
  robots: env.stage === 'production' ? { index: true, follow: true } : { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#1A245A', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">
        <GoogleTagManager />
        <OpenAiPixel />
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-navy-800 focus:px-4 focus:py-2 focus:text-mist-50">
          {t('common.skipToContent')}
        </a>
        <LocalModeBanner />
        {children}
        <WhatsAppButton />
      </body>
    </html>
  );
}
