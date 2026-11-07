import { PasswordResetForm } from '@/components/account/PasswordResetForm';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: 'Reset your password', description: 'Reset the password for your RootsLocker account.', path: '/forgot-password/' });

export default function ForgotPasswordPage() {
  return <PasswordResetForm realm="customer" />;
}
