import { Suspense } from 'react';
import { DevLogin } from '@/components/account/DevLogin';
import { Loading } from '@/components/ui';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: 'Local sign-in', description: 'Simulated sign-in for local development and testing only.', path: '/dev-login/' });

export default function DevLoginPage() {
  return (
    <Suspense fallback={<Loading />}>
      <DevLogin />
    </Suspense>
  );
}
