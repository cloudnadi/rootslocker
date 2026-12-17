'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Alert, Button, Card, Input } from '@/components/ui';
import { t } from '@/i18n';
import { useOptionalAuth } from '@/lib/auth/AuthProvider';
import { authClient } from '@/lib/auth/client';
import type { Realm, SignInResult } from '@/lib/auth/types';
import { isLocalDevAuth } from '@/lib/env';
import { RawImage } from '@/components/ui/RawImage';

/** QR code + manual setup key for enrolling an authenticator app (TOTP). */
function AuthenticatorEnrolment({ secret, otpauthUri }: { secret: string; otpauthUri: string }) {
  const [qr, setQr] = useState<string>();
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(otpauthUri, { margin: 1, width: 200 }).then((url) => live && setQr(url)).catch(() => live && setQr(undefined));
    return () => { live = false; };
  }, [otpauthUri]);
  return (
    <div className="space-y-3 text-sm text-charcoal-800">
      <p>{t('auth.mfaSetupScan')}</p>
      {qr && <RawImage src={qr} alt={t('auth.mfaSetupQrAlt')} width={200} height={200} className="rounded-xl border border-charcoal-900/10 bg-white p-2" />}
      <p>{t('auth.mfaSetupManual')}</p>
      <code className="block break-all rounded-lg bg-mist-100 px-3 py-2 font-mono text-xs tracking-wider">{secret.replace(/(.{4})/g, '$1 ').trim()}</code>
      <p>{t('auth.mfaSetupCode')}</p>
    </div>
  );
}

const noSubscribe = () => () => undefined;

export { safeNext } from '@/lib/safe-next';
import { safeNext } from '@/lib/safe-next';

export function SignInForm({ realm }: { realm: Realm }) {
  const router = useRouter();
  const home = realm === 'admin' ? '/admin/' : '/account/';
  // The admin login page shares its AuthProvider with the admin pages, so the provider must
  // learn about the new session before navigating — otherwise the guard sees "signed out".
  const auth = useOptionalAuth();
  const [step, setStep] = useState<'credentials' | 'mfa' | 'newPassword' | 'mfaSetup'>('credentials');
  const [enrolment, setEnrolment] = useState<{ secret: string; otpauthUri: string }>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Sent here after a customer deactivated their account, or when a deactivated account's session was ended.
  // Read from the URL in the browser only (the page is static HTML), so the server render shows no notice.
  const deactivated = useSyncExternalStore(
    noSubscribe,
    () => realm === 'customer' && new URLSearchParams(window.location.search).get('deactivated') === '1',
    () => false,
  );

  async function handle(result: SignInResult) {
    if (result.status === 'SIGNED_IN') {
      await auth?.refresh();
      router.replace(safeNext(new URLSearchParams(window.location.search).get('next'), home));
    }
    else if (result.status === 'MFA_REQUIRED') setStep('mfa');
    else if (result.status === 'NEW_PASSWORD_REQUIRED') setStep('newPassword');
    else if (result.status === 'MFA_SETUP') {
      setEnrolment({ secret: result.secret, otpauthUri: result.otpauthUri });
      setStep('mfaSetup');
    }
    else if (result.status === 'NOT_CONFIRMED') setError(t('auth.verifyTitle'));
  }

  async function run(fn: () => Promise<SignInResult>) {
    setBusy(true);
    setError(undefined);
    try {
      await handle(await fn());
    } catch (err) {
      // Cognito refuses a disabled (deactivated) customer account with "User is disabled.".
      const message = (err as Error).message;
      if (realm === 'customer' && /user is disabled/i.test(message ?? '')) setError(t('auth.accountDeactivated'));
      else setError(message || t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  const client = authClient(realm);
  return (
    <Card>
      <h1 className="font-display text-3xl font-semibold">
        {step === 'mfaSetup' ? t('auth.mfaSetupTitle') : step === 'newPassword' ? t('auth.newPasswordTitle') : step === 'mfa' ? t('auth.mfaTitle') : realm === 'admin' ? t('auth.adminLoginTitle') : t('auth.loginTitle')}
      </h1>
      <p className="mt-2 text-charcoal-600">
        {step === 'mfaSetup' ? t('auth.mfaSetupIntro') : step === 'mfa' ? t('auth.mfaIntro') : step === 'newPassword' ? t('auth.passwordHint') : realm === 'admin' ? t('auth.adminLoginIntro') : t('auth.loginIntro')}
      </p>
      {deactivated && <div className="mt-4" role="status"><Alert tone="info">{t('auth.accountDeactivated')}</Alert></div>}
      {isLocalDevAuth && (
        <div className="mt-4">
          <Alert tone="warning">
            <Link className="font-semibold underline" href={`/dev-login/?realm=${realm}`}>{t('auth.devLogin')}</Link>
          </Alert>
        </div>
      )}
      <div className="mt-6">
        {step === 'credentials' && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(() => client.signIn(String(f.get('email')), String(f.get('password'))));
            }}
          >
            <Input name="email" type="email" label={t('auth.email')} autoComplete="email" required />
            <Input name="password" type="password" label={t('auth.password')} autoComplete="current-password" required />
            {error && <Alert tone="error">{error}</Alert>}
            <Button type="submit" loading={busy} className="w-full">{busy ? t('auth.signingIn') : t('auth.signIn')}</Button>
          </form>
        )}
        {step === 'mfa' && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(() => client.submitMfa(String(new FormData(e.currentTarget).get('code')))); }}>
            <Input name="code" label={t('auth.mfaCode')} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required />
            {error && <Alert tone="error">{error}</Alert>}
            <Button type="submit" loading={busy} className="w-full">{t('auth.mfaVerify')}</Button>
          </form>
        )}
        {step === 'mfaSetup' && enrolment && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(() => client.verifyMfaSetup(String(new FormData(e.currentTarget).get('code')))); }}>
            <AuthenticatorEnrolment secret={enrolment.secret} otpauthUri={enrolment.otpauthUri} />
            <Input name="code" label={t('auth.mfaCode')} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required />
            {error && <Alert tone="error">{error}</Alert>}
            <Button type="submit" loading={busy} className="w-full">{t('auth.mfaVerify')}</Button>
          </form>
        )}
        {step === 'newPassword' && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(() => client.completeNewPassword(String(new FormData(e.currentTarget).get('password')))); }}>
            <Input name="password" type="password" label={t('auth.newPassword')} hint={t('auth.passwordHint')} autoComplete="new-password" minLength={12} required />
            {error && <Alert tone="error">{error}</Alert>}
            <Button type="submit" loading={busy} className="w-full">{t('common.save')}</Button>
          </form>
        )}
      </div>
      {realm === 'admin' && step === 'credentials' && (
        <div className="mt-6 text-sm">
          <Link href="/admin/forgot-password/" className="font-semibold text-accent-700 underline">{t('auth.forgot')}</Link>
        </div>
      )}
      {realm === 'customer' && step === 'credentials' && (
        <div className="mt-6 flex flex-wrap justify-between gap-2 text-sm">
          <Link href="/forgot-password/" className="font-semibold text-accent-700 underline">{t('auth.forgot')}</Link>
          <span>{t('auth.noAccount')} <Link href="/register/" className="font-semibold text-accent-700 underline">{t('auth.createAccount')}</Link></span>
        </div>
      )}
    </Card>
  );
}
