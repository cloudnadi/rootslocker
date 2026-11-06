'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { authClient } from '@/lib/auth/client';
import { safeNext } from './SignInForm';

/**
 * Sends a customer who is already signed in from /login/ or /register/ to their account (or to the page
 * the link asked for with ?next=). It checks once when the page opens, so signing in or registering on
 * this page is never interrupted.
 */
export function RedirectIfSignedIn() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next');
  useEffect(() => {
    let live = true;
    authClient('customer')
      .currentSession()
      .then((s) => live && s && router.replace(safeNext(next, '/account/')))
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);
  return null;
}
