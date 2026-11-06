import { Suspense } from 'react';
import { RedirectIfSignedIn } from '@/components/account/RedirectIfSignedIn';
import { RegisterFlow } from '@/components/account/RegisterFlow';

export const metadata = { title: 'Create your account' };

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
