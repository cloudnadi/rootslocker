'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { authClient } from './client';
import { clearApiCache } from '../api';
import type { Realm, Session } from './types';

interface AuthState {
  realm: Realm;
  session: Session | null;
  loading: boolean;
  refresh: () => Promise<Session | null>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ realm, children }: { realm: Realm; children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const s = await authClient(realm).currentSession();
    setSession(s);
    setLoading(false);
    return s;
  }, [realm]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signOut = useCallback(async () => {
    clearApiCache(); // no cached profile survives sign-out
    await authClient(realm).signOut();
    setSession(null);
  }, [realm]);

  const value = useMemo(() => ({ realm, session, loading, refresh, signOut }), [realm, session, loading, refresh, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Like useAuth, but returns null outside an AuthProvider (e.g. sign-in pages without one). */
export function useOptionalAuth() {
  return useContext(AuthContext);
}
