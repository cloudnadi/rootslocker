import { Suspense } from 'react';
import { RedirectIfSignedIn } from '@/components/account/RedirectIfSignedIn';
import { RegisterFlow } from '@/components/account/RegisterFlow';

import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: 'Create your account', description: 'Create a free RootsLocker account and get your own India locker address for shopping from Indian stores.', path: '/register/' });

export default function RegisterPage() {
  return (
    <>
      <Suspense fallback={null}>
        <RedirectIfSignedIn />
      </Suspense>
      <RegisterFlow />
    </>
  );
}
