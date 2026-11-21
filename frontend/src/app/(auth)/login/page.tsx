import { SignInForm } from '@/components/account/SignInForm';
import { RedirectIfSignedIn } from '@/components/account/RedirectIfSignedIn';
import { pageMetadata } from '@/lib/seo';

// Sign-in pages are not for search engines (the auth layout sets noindex); they still get a title, description and canonical.
export const metadata = pageMetadata({ title: 'Sign in', description: 'Sign in to your RootsLocker account to see your locker, shipments and payments.', path: '/login/' });

// The form is in the page's HTML from the start (nothing here reads the URL while rendering), so there is no
// loading screen; "already signed in? go to your account" is checked in the background after the page appears.
export default function LoginPage() {
  return (
    <>
      <RedirectIfSignedIn />
      <SignInForm realm="customer" />
    </>
  );
}
