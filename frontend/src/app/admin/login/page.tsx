import { Suspense } from 'react';
import { SignInForm } from '@/components/account/SignInForm';
import { Loading } from '@/components/ui';

export default function AdminLoginPage() {
  return (
    <Suspense fallback={<Loading />}>
      <SignInForm realm="admin" />
    </Suspense>
  );
}
