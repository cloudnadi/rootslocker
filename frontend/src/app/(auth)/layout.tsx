import Link from 'next/link';
import { LogoFull } from '@/components/brand/Logo';

export const metadata = { robots: { index: false } };

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-mist-100">
      <header className="px-4 py-5 sm:px-8">
        <Link href="/" aria-label="RootsLocker home"><LogoFull className="h-14 w-auto sm:h-16" /></Link>
      </header>
      <main id="main" className="flex flex-1 items-start justify-center px-4 pb-16 pt-6">
        <div className="w-full max-w-lg">{children}</div>
      </main>
    </div>
  );
}
