import { Suspense } from 'react';
import { DevLogin } from '@/components/account/DevLogin';
import { Loading } from '@/components/ui';

export default function DevLoginPage() {
  return (
    <Suspense fallback={<Loading />}>
      <DevLogin />
    </Suspense>
  );
}
