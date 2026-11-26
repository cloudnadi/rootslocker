import { useCallback, useEffect, useState } from 'react';
import { api, clearApiCache } from '../api';
import { authClient } from './client';

export type SessionState = 'loading' | 'in' | 'out';

/**
 * Whether a customer is signed in, for pages that have no AuthProvider (the public site header).
 * The site is a static export, so this is only known in the browser: the state is 'loading' until
 * the stored session has been read, and the header holds its space meanwhile so nothing jumps.
 * Other tabs signing in or out are picked up through the storage event.
 */
export function useCustomerSession() {
  const [state, setState] = useState<SessionState>('loading');
  const [lockerId, setLockerId] = useState<string>();

  const check = useCallback(async () => {
    try {
      const signedIn = !!(await authClient('customer').currentSession());
      setState(signedIn ? 'in' : 'out');
      if (!signedIn) return setLockerId(undefined);
      // The locker ID is only for the "My account · ROOTS-xxxxxx" label: the header works without it.
      api<{ profile: { lockerId?: string } | null }>('/me').then((me) => setLockerId(me.profile?.lockerId), () => undefined);
    } catch {
      setState('out');
    }
  }, []);

  useEffect(() => {
    void check();
    const onStorage = () => void check();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [check]);

  const signOut = useCallback(async () => {
    try {
      clearApiCache();
      await authClient('customer').signOut();
    } finally {
      setState('out');
      setLockerId(undefined);
    }
  }, []);

  return { state, signOut, lockerId };
}
