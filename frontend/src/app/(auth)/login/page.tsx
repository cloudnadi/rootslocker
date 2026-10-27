import { Suspense } from 'react';
import { SignInForm } from '@/components/account/SignInForm';
import { Loading } from '@/components/ui';

export const metadata = { title: 'Login' };

export default function LoginPage() {
  return (
    <Suspense fallback={<Loading />}>
      <SignInForm realm="customer" />
    </Suspense>
  );
}
