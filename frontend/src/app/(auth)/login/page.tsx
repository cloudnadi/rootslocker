import { Suspense } from 'react';
import { SignInForm } from '@/components/account/SignInForm';
import { RedirectIfSignedIn } from '@/components/account/RedirectIfSignedIn';
import { Loading } from '@/components/ui';

import { pageMetadata } from '@/lib/seo';

// Sign-in pages are not for search engines (the auth layout sets noindex); they still get a title, description and canonical.
export const metadata = pageMetadata({ title: 'Sign in', description: 'Sign in to your RootsLocker account to see your locker, shipments and payments.', path: '/login/' });

export default function LoginPage() {
  return (
    <Suspense fallback={<Loading />}>
      <RedirectIfSignedIn />
      <SignInForm realm="customer" />
    </Suspense>
  );
}
