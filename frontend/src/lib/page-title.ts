'use client';

import { useEffect } from 'react';

export const SITE_NAME = 'RootsLocker';

/** Sets the browser tab title ("My Locker | RootsLocker"). Pass undefined while the name is still loading. */
export function useDocumentTitle(title?: string) {
  useEffect(() => {
    if (title) document.title = `${title} | ${SITE_NAME}`;
  }, [title]);
}

/** Titles of the account pages that have no record of their own to name (the others set theirs from their record). */
export const ACCOUNT_TITLES: Record<string, string> = {
  '/account/': 'My Account',
  '/account/locker/': 'My Locker',
  '/account/packages/new/': 'Register expected package',
  '/account/shopping-list/': 'My shopping list',
  '/account/shopping-requests/': 'Shopping requests',
  '/account/shopping-requests/new/': 'New shopping request',
  '/account/quotations/': 'Quotations',
  '/account/shipments/': 'Shipments',
  '/account/shipments/new/': 'Request shipping',
  '/account/gifts/': 'Gifts',
  '/account/gifts/new/': 'Send a gift',
  '/account/payments/': 'Payments',
  '/account/notifications/': 'Notifications',
  '/account/support/': 'Support',
  '/account/support/new/': 'New support request',
  '/account/help/': 'Help & prices',
  '/account/profile/': 'My profile',
  '/account/onboarding/': 'Complete your profile',
};
