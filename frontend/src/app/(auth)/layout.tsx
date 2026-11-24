import Link from 'next/link';
import { LogoFull } from '@/components/brand/Logo';
import { t } from '@/i18n';

export const metadata = { robots: { index: false } };

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-mist-100">
      <header className="flex items-center justify-between gap-4 px-4 py-5 sm:px-8">
        <Link href="/" aria-label="RootsLocker home"><LogoFull className="h-14 w-auto sm:h-16" /></Link>
        <Link href="/" className="text-sm font-semibold text-navy-800 underline underline-offset-2" data-testid="back-to-site">{t('auth.backToSite')}</Link>
      </header>
      <main id="main" className="flex flex-1 items-start justify-center px-4 pb-16 pt-6">
        <div className="w-full max-w-lg">{children}</div>
      </main>
    </div>
  );
}
