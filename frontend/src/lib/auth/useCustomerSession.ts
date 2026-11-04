import { useCallback, useEffect, useState } from 'react';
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

  const check = useCallback(async () => {
    try {
      setState((await authClient('customer').currentSession()) ? 'in' : 'out');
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
      await authClient('customer').signOut();
    } finally {
      setState('out');
    }
  }, []);

  return { state, signOut };
}
