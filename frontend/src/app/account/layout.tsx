import { AccountShell } from '@/components/account/AccountShell';
import { earlySignInRedirect } from '@/lib/auth/early-redirect';

export const metadata = { title: 'My Account', robots: { index: false, follow: false } };

export default function AccountLayout({ children }: { children: React.ReactNode }) {
  const early = earlySignInRedirect();
  return (
    <>
      {early && <script dangerouslySetInnerHTML={{ __html: early }} />}
      <AccountShell>{children}</AccountShell>
    </>
  );
}
