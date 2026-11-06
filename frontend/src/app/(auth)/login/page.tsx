import { Suspense } from 'react';
import { SignInForm } from '@/components/account/SignInForm';
import { RedirectIfSignedIn } from '@/components/account/RedirectIfSignedIn';
import { Loading } from '@/components/ui';

export const metadata = { title: 'Login' };

export default function LoginPage() {
  return (
    <Suspense fallback={<Loading />}>
      <RedirectIfSignedIn />
      <SignInForm realm="customer" />
    </Suspense>
  );
}
