import { AccountShell } from '@/components/account/AccountShell';

export const metadata = { title: 'My Account', robots: { index: false, follow: false } };

export default function AccountLayout({ children }: { children: React.ReactNode }) {
  return <AccountShell>{children}</AccountShell>;
}
