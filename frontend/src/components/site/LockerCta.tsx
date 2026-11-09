'use client';

import type { ComponentProps } from 'react';
import { LinkButton } from '@/components/ui';
import { useCustomerSession } from '@/lib/auth/useCustomerSession';

/**
 * The "get a locker" call to action. A signed-out visitor goes to /register/; a signed-in customer has
 * a locker already, so the same button takes them to it (and never shows sign-up wording or a /register/ link).
 */
export function LockerCta({ label, signedInLabel, ...button }: { label: string; signedInLabel: string } & Omit<ComponentProps<typeof LinkButton>, 'href' | 'children'>) {
  const { state } = useCustomerSession();
  const signedIn = state === 'in';
  return (
    <LinkButton {...button} href={signedIn ? '/account/locker/' : '/register/'}>
      {signedIn ? signedInLabel : label}
    </LinkButton>
  );
}
