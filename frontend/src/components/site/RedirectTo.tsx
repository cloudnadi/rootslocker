'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Client-side redirect for moved pages (the site is a static export, so no server redirects). */
export function RedirectTo({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => router.replace(href), [router, href]);
  return (
    <p className="mx-auto max-w-xl px-4 py-24 text-center">
      This page has moved to <Link className="font-semibold text-forest-800 underline" href={href}>{href}</Link>.
    </p>
  );
}
