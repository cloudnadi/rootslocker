'use client';

import { getCountry } from '@rootslocker/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { flushSync } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import { PasswordChecklist } from '@/components/account/PasswordChecklist';
import { NotShippableConfirm, flaggedFromError, type ChosenShipCheck } from '@/components/ship-check/ItemShipCheck';
import { Alert, Button, Card, Checkbox, Input, Loading, Textarea } from '@/components/ui';
import { CountrySelect } from '@/components/ui/CountrySelect';
import { t } from '@/i18n';
import { api, ApiError, uploadToPresignedUrl } from '@/lib/api';
import { authClient } from '@/lib/auth/client';
import { codeErrorMessage, resendCodeNeutral } from '@/lib/auth/neutral-signup';
import { useCustomerSession } from '@/lib/auth/useCustomerSession';
import { detectCountry } from '@/lib/country';
import { browserBlobStore, type BlobStore } from '@/lib/draft-blobs';
import {
  MAX_ITEMS,
  clearDraft,
  clearPending,
  emptyDraft,
  hasContent,
  imageError,
  loadDraft,
  loadPending,
  newItem,
  saveDraft,
  savePending,
  validateDraft,
  type DraftErrors,
  type DraftImage,
  type DraftItem,
  type PendingSignup,
  type RequestDraft,
} from '@/lib/guest-request';
import { startGuestAccount, submitRequest, verifyGuestAccount } from '@/lib/guest-request-flow';
import { passwordMeetsPolicy } from '@/lib/password';

type Step = 'form' | 'account' | 'verify' | 'working';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const message = (err: unknown) => (err instanceof ApiError ? [err.message, ...(err.details ?? []).map((d) => `${d.path}: ${d.message}`)].join(' — ') : err instanceof Error && err.message ? err.message : t('common.errorGeneric'));

interface AccountForm { fullName: string; email: string; country: string; password: string; confirm: string; terms: boolean }
const NEXT_PATH = '/personal-shopper/request/';

/**
 * The Personal Shopper request for people who are not signed in. The draft (text in localStorage, files in IndexedDB)
 * is kept until the request is sent. On "send" a signed-out visitor creates their account in one step (name, email,
 * country, password), verifies their email, and the request is attached to the new account.
 */
export function GuestRequestForm() {
  const router = useRouter();
  const session = useCustomerSession();
  const blobs = useRef<BlobStore>(undefined);
  blobs.current ??= browserBlobStore();

  const [draft, setDraft] = useState<RequestDraft>(() => emptyDraft());
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [hydrated, setHydrated] = useState(false);
  const [restored, setRestored] = useState(false);
  const [saveOk, setSaveOk] = useState(true);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [imageMsg, setImageMsg] = useState<Record<number, string>>({});
  const [step, setStep] = useState<Step>('form');
  const [account, setAccount] = useState<AccountForm>({ fullName: '', email: '', country: '', password: '', confirm: '', terms: false });
  const [accErrors, setAccErrors] = useState<Partial<Record<keyof AccountForm, string>>>({});
  const password = useRef('');
  const [pending, setPending] = useState<PendingSignup>();
  const [code, setCode] = useState('');
  const [verifyPassword, setVerifyPassword] = useState('');
  const [info, setInfo] = useState<string>();
  const [error, setError] = useState<string>();
  const [needSignIn, setNeedSignIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flagged, setFlagged] = useState<Map<number, ChosenShipCheck>>();
  const [acknowledged, setAcknowledged] = useState(false);

  // Read the saved draft once the page is in the browser (not during the static build, so the HTML stays the same for everyone).
  useEffect(() => {
    const saved = loadDraft(window.localStorage);
    if (saved) {
      setDraft(saved);
      setRestored(hasContent(saved));
    }
    const p = loadPending(window.localStorage);
    if (p) {
      setPending(p);
      setAccount((a) => ({ ...a, fullName: p.fullName, email: p.email, country: p.country }));
      setStep('verify');
    } else {
      const guess = detectCountry();
      if (guess) setAccount((a) => ({ ...a, country: a.country || guess }));
    }
    setHydrated(true);
  }, []);

  // A signed-in customer has nothing pending.
  useEffect(() => {
    if (session.state === 'in') {
      clearPending(window.localStorage);
      if (step === 'verify' && !busy) {
        setPending(undefined);
        setStep('form');
      }
    }
  }, [session.state, step, busy]);

  // Keep the draft: shortly after every change, and immediately when the page is hidden or closed.
  useEffect(() => {
    if (!hydrated) return;
    const timer = setTimeout(() => setSaveOk(saveDraft(window.localStorage, draft)), 250);
    return () => clearTimeout(timer);
  }, [draft, hydrated]);
  useEffect(() => {
    if (!hydrated) return;
    const flush = () => saveDraft(window.localStorage, draftRef.current);
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [hydrated]);

  /** Updates one item and clears the messages of the fields that changed. */
  function patchItem(key: number, p: Partial<DraftItem>) {
    setDraft((d) => ({ ...d, items: d.items.map((i) => (i.key === key ? { ...i, ...p } : i)) }));
    setErrors((e) => {
      if (!e[key]) return e;
      const next = { ...e[key] };
      for (const f of Object.keys(p)) delete next[f as keyof typeof next];
      return { ...e, [key]: next };
    });
  }

  async function addFiles(item: DraftItem, files: FileList | null) {
    if (!files?.length) return;
    const added: DraftImage[] = [];
    let msg: string | undefined;
    for (const f of Array.from(files)) {
      const bad = imageError(f, item.images.length + added.length);
      if (bad) {
        msg = bad === 'count' ? t('site.request.imageCount') : t(`site.request.image${bad === 'type' ? 'Type' : bad === 'size' ? 'Size' : 'Empty'}`, { name: f.name });
        if (bad === 'count') break;
        continue;
      }
      const id = crypto.randomUUID();
      await blobs.current!.put(id, f);
      added.push({ id, name: f.name, type: f.type, size: f.size });
    }
    setImageMsg((m) => ({ ...m, [item.key]: msg ?? '' }));
    if (added.length) setDraft((d) => ({ ...d, items: d.items.map((i) => (i.key === item.key ? { ...i, images: [...i.images, ...added] } : i)) }));
  }

  async function removeImage(item: DraftItem, img: DraftImage) {
    await blobs.current!.delete(img.id);
    patchItem(item.key, { images: item.images.filter((x) => x.id !== img.id) });
    setImageMsg((m) => ({ ...m, [item.key]: '' }));
  }

  async function removeItem(item: DraftItem) {
    await Promise.all(item.images.map((i) => blobs.current!.delete(i.id)));
    setDraft((d) => ({ ...d, items: d.items.filter((i) => i.key !== item.key) }));
  }

  async function discard() {
    if (!window.confirm(t('site.request.discardConfirm'))) return;
    clearDraft(window.localStorage);
    await blobs.current!.clear();
    setDraft(emptyDraft());
    setErrors({});
    setRestored(false);
    setPending(undefined);
    setStep('form');
  }

  /** Sends the request for the signed-in customer, then clears the draft and opens the request. */
  async function send() {
    setStep('working');
    setError(undefined);
    try {
      const res = await submitRequest({ api, upload: uploadToPresignedUrl, blobs: blobs.current! }, draftRef.current, acknowledged);
      clearDraft(window.localStorage);
      await blobs.current!.clear();
      router.replace(`/account/shopping-requests/view/?id=${res.id}&created=1`);
    } catch (err) {
      const f = flaggedFromError(err);
      if (f) {
        setFlagged(f);
        setAcknowledged(false);
      } else setError(message(err));
      setStep('form');
    }
  }

  function onContinue(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const found = validateDraft(draft);
    flushSync(() => setErrors(found)); // draw the messages now, so focus can go to the first invalid field
    const firstKey = draft.items.find((i) => found[i.key])?.key;
    if (firstKey !== undefined) {
      form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    if (session.state === 'in') void send();
    else {
      setStep('account');
      window.scrollTo({ top: 0 });
    }
  }

  /** Updates an account field and clears its message as soon as the person edits it. */
  const setField = <K extends keyof AccountForm>(k: K, v: AccountForm[K]) => {
    setAccount((a) => ({ ...a, [k]: v }));
    setAccErrors((e) => (e[k] ? { ...e, [k]: undefined } : e));
  };

  async function onCreateAccount(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const found: typeof accErrors = {};
    if (!account.fullName.trim()) found.fullName = t('common.fieldErrors.required');
    if (!account.email.trim()) found.email = t('common.fieldErrors.required');
    else if (!EMAIL.test(account.email.trim())) found.email = t('common.fieldErrors.email');
    if (!account.country) found.country = t('common.fieldErrors.required');
    if (!passwordMeetsPolicy(account.password)) found.password = t('site.request.passwordRules');
    if (account.confirm !== account.password) found.confirm = t('auth.passwordsDontMatch');
    if (!account.terms) found.terms = t('common.fieldErrors.required');
    flushSync(() => setAccErrors(found));
    const first = (['fullName', 'email', 'country', 'password', 'confirm', 'terms'] as const).find((k) => found[k]);
    if (first) {
      form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setBusy(true);
    setError(undefined);
    const currency = getCountry(account.country)?.defaultCurrency ?? 'USD';
    try {
      await startGuestAccount({ auth: authClient('customer') }, { fullName: account.fullName, email: account.email, country: account.country, currency, password: account.password });
      password.current = account.password;
      const p = { email: account.email.trim(), fullName: account.fullName.trim(), country: account.country, currency };
      savePending(window.localStorage, p);
      saveDraft(window.localStorage, draftRef.current);
      setPending(p);
      setStep('verify');
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function onVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!pending) return;
    // The account is created with this password when the code is checked (BUG-012), so it must meet the rules.
    const chosen = password.current || verifyPassword;
    if (!passwordMeetsPolicy(chosen)) return setError(t('site.request.passwordRules'));
    setBusy(true);
    setError(undefined);
    try {
      const outcome = await verifyGuestAccount({ auth: authClient('customer'), api }, { ...pending, code, password: chosen });
      clearPending(window.localStorage);
      if (outcome.status === 'SIGNED_IN') {
        setBusy(false);
        await send();
        return;
      }
      setNeedSignIn(true);
      setPending(undefined);
      setStep('form');
    } catch (err) {
      // A wrong code and a code typed for an existing account read the same (BUG-014).
      setError(err instanceof ApiError ? message(err) : codeErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (step === 'working') {
    return (
      <Card>
        <div role="status" aria-live="polite" className="flex items-center gap-3"><Loading label={t('site.request.working')} /></div>
      </Card>
    );
  }

  if (step === 'verify' && pending) {
    return (
      <Card>
        <h2 className="font-display text-2xl font-semibold text-navy-900">{t('auth.verifyTitle')}</h2>
        <p className="mt-2 text-charcoal-700">{t('auth.verifyIntro', { email: pending.email })}</p>
        <p className="mt-2 text-sm text-muted">{t('site.request.verifyNote')}</p>
        <form onSubmit={onVerify} className="mt-6 space-y-4" noValidate={false}>
          <Input name="code" label={t('auth.code')} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} />
          {!password.current && <Input name="verifyPassword" type="password" label={t('site.request.verifyPassword')} autoComplete="current-password" required value={verifyPassword} onChange={(e) => setVerifyPassword(e.target.value)} />}
          {error && <Alert tone="error">{error}</Alert>}
          {info && <div role="status"><Alert tone="success">{info}</Alert></div>}
          <div className="flex flex-wrap items-center gap-4">
            <Button type="submit" loading={busy}>{t('site.request.verifySend')}</Button>
            <button type="button" className="text-sm font-semibold text-navy-800 underline underline-offset-2" onClick={async () => { setError(undefined); try { await resendCodeNeutral(authClient('customer'), pending.email); setInfo(t('auth.resent')); } catch (err) { setError(codeErrorMessage(err)); } }}>{t('auth.resend')}</button>
            <button type="button" className="text-sm font-semibold text-navy-800 underline underline-offset-2" onClick={() => { clearPending(window.localStorage); password.current = ''; setPending(undefined); setStep('account'); }}>{t('site.request.differentEmail')}</button>
          </div>
        </form>
        <p className="mt-6 text-sm text-charcoal-700" data-testid="verify-have-account">
          {t('auth.verifyHaveAccount')} <Link href={`/login/?next=${encodeURIComponent(NEXT_PATH)}`} className="font-semibold text-navy-800 underline">{t('auth.signIn')}</Link> · <Link href="/forgot-password/" className="font-semibold text-navy-800 underline">{t('auth.verifyResetPassword')}</Link>
        </p>
      </Card>
    );
  }

  if (step === 'account') {
    const count = draft.items.length;
    const fieldError = (k: keyof AccountForm) => accErrors[k];
    return (
      <Card>
        <h2 className="font-display text-2xl font-semibold text-navy-900">{t('site.request.accountTitle')}</h2>
        <p className="mt-2 text-charcoal-700">{t('site.request.accountIntro')}</p>
        <p className="mt-3 text-sm font-semibold text-charcoal-900" data-testid="request-summary">{count === 1 ? t('site.request.summaryOne') : t('site.request.summary', { count })}: {draft.items.map((i) => i.productName.trim()).filter(Boolean).join(', ')}</p>
        <form onSubmit={onCreateAccount} noValidate className="mt-6 grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><Input name="fullName" label={t('auth.fullName')} autoComplete="name" maxLength={120} value={account.fullName} error={fieldError('fullName')} onChange={(e) => setField('fullName', e.target.value)} /></div>
          <Input name="email" type="email" label={t('auth.email')} autoComplete="email" value={account.email} error={fieldError('email')} onChange={(e) => setField('email', e.target.value)} />
          <CountrySelect residence name="country" label={t('auth.country')} value={account.country} error={fieldError('country')} onChange={(e) => setField('country', e.target.value)} />
          <Input name="password" type="password" label={t('auth.password')} autoComplete="new-password" value={account.password} error={fieldError('password')} hint={<PasswordChecklist id="guest-password-checklist" password={account.password} />} onChange={(e) => setField('password', e.target.value)} />
          <Input name="confirm" type="password" label={t('auth.confirmPassword')} autoComplete="new-password" value={account.confirm} error={fieldError('confirm')} onChange={(e) => setField('confirm', e.target.value)} />
          <div className="sm:col-span-2">
            <Checkbox name="terms" checked={account.terms} error={fieldError('terms')} onChange={(e) => setField('terms', e.target.checked)} label={<>{t('auth.acceptTermsStart')} <Link className="underline" href="/legal/terms/">{t('legal.links.terms')}</Link> {t('auth.acceptTermsAnd')} <Link className="underline" href="/legal/privacy/">{t('legal.links.privacy')}</Link></>} />
          </div>
          {error && <div className="sm:col-span-2"><Alert tone="error">{error}</Alert></div>}
          <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
            <Button type="submit" loading={busy} className="px-8 py-3">{t('site.request.createAndSend')}</Button>
            <button type="button" className="text-sm font-semibold text-navy-800 underline underline-offset-2" onClick={() => setStep('form')}>{t('site.request.edit')}</button>
          </div>
          <p className="text-center text-sm sm:col-span-2">{t('auth.haveAccount')} <Link href={`/login/?next=${encodeURIComponent(NEXT_PATH)}`} className="font-semibold text-accent-700 underline">{t('auth.signIn')}</Link></p>
        </form>
      </Card>
    );
  }

  const prohibited = flagged ? draft.items.flatMap((it, idx) => (flagged.has(idx) ? [it.productName || t('shopping.item', { n: idx + 1 })] : [])) : [];
  return (
    <form onSubmit={onContinue} noValidate className="space-y-6" data-testid="guest-request-form">
      {needSignIn && <div role="status"><Alert tone="success">{t('site.request.needSignIn')} <Link className="font-semibold underline" href={`/login/?next=${encodeURIComponent(NEXT_PATH)}`}>{t('site.request.needSignInLink')}</Link></Alert></div>}
      {flagged && <Alert tone="info" title={t('site.request.flaggedTitle')}>{t('shopping.flaggedHint')}</Alert>}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm" aria-live="polite">
        <span className="text-muted" data-testid="draft-status">
          {!hydrated ? '' : !saveOk ? t('site.request.draftNotSaved') : restored ? t('site.request.draftRestored') : hasContent(draft) ? t('site.request.draftSaved') : ''}
        </span>
        {hydrated && hasContent(draft) && <button type="button" onClick={() => void discard()} className="font-semibold text-navy-800 underline underline-offset-2">{t('site.request.discard')}</button>}
      </div>
      {draft.items.map((it, idx) => {
        const e = errors[it.key] ?? {};
        return (
          <Card key={it.key}>
            <fieldset className="grid gap-4 sm:grid-cols-2" data-item-key={it.key}>
              <legend className="mb-4 flex w-full items-center justify-between text-lg font-bold">{t('shopping.item', { n: idx + 1 })}</legend>
              <div className="sm:col-span-2"><Input name={`productName-${idx}`} label={t('shopping.productName')} maxLength={200} value={it.productName} error={e.productName && t(`site.request.itemErrors.${e.productName}`)} onChange={(ev) => patchItem(it.key, { productName: ev.target.value })} /></div>
              <div className="sm:col-span-2"><Input name={`productUrl-${idx}`} type="url" label={t('shopping.productUrl')} optional placeholder="https://" value={it.productUrl} error={e.productUrl && t(`site.request.itemErrors.${e.productUrl}`)} onChange={(ev) => patchItem(it.key, { productUrl: ev.target.value })} /></div>
              <Input name={`preferredStore-${idx}`} label={t('shopping.preferredStore')} optional value={it.preferredStore} onChange={(ev) => patchItem(it.key, { preferredStore: ev.target.value })} />
              <Input name={`brand-${idx}`} label={t('shopping.brand')} optional value={it.brand} onChange={(ev) => patchItem(it.key, { brand: ev.target.value })} />
              <Input name={`quantity-${idx}`} type="number" min={1} max={100} label={t('shopping.quantity')} value={it.quantity} error={e.quantity && t(`site.request.itemErrors.${e.quantity}`)} onChange={(ev) => patchItem(it.key, { quantity: ev.target.value })} />
              <Input name={`budget-${idx}`} type="number" min={0} step="1" label={t('shopping.maxBudget')} optional value={it.budget} error={e.budget && t(`site.request.itemErrors.${e.budget}`)} onChange={(ev) => patchItem(it.key, { budget: ev.target.value })} />
              <Input name={`size-${idx}`} label={t('shopping.size')} optional value={it.size} onChange={(ev) => patchItem(it.key, { size: ev.target.value })} />
              <Input name={`color-${idx}`} label={t('shopping.color')} optional value={it.color} onChange={(ev) => patchItem(it.key, { color: ev.target.value })} />
              <div className="sm:col-span-2"><Input name={`origin-${idx}`} label={t('shopping.origin')} optional value={it.origin} onChange={(ev) => patchItem(it.key, { origin: ev.target.value })} /></div>
              <div className="sm:col-span-2"><Textarea name={`notes-${idx}`} label={t('shopping.notes')} placeholder={t('shopping.notesPlaceholder')} optional rows={3} maxLength={1000} value={it.notes} onChange={(ev) => patchItem(it.key, { notes: ev.target.value })} /></div>
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <span className="text-sm font-semibold text-charcoal-900" id={`images-label-${it.key}`}>{t('site.request.imagesTitle')} <span className="font-normal text-charcoal-500">({t('common.optional')})</span></span>
                <label className="inline-flex w-fit cursor-pointer items-center rounded-full border border-navy-800 px-5 py-2.5 text-sm font-semibold text-navy-800 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-navy-800 hover:bg-navy-800/5">
                  {t('site.request.imagesAdd')}
                  <input type="file" name={`images-${idx}`} className="sr-only" multiple accept="image/jpeg,image/png,image/webp,application/pdf" aria-labelledby={`images-label-${it.key}`} aria-describedby={`images-hint-${it.key}`} onChange={(ev) => { void addFiles(it, ev.target.files); ev.target.value = ''; }} />
                </label>
                <p id={`images-hint-${it.key}`} className="text-xs text-charcoal-600">{t('site.request.imagesOnDevice')}</p>
                <p className="text-xs font-semibold text-[#7A3522]" role="alert">{imageMsg[it.key]}</p>
                {it.images.length > 0 && (
                  <ul className="space-y-1.5" data-testid="draft-images" aria-label={t('site.request.imagesCount', { count: it.images.length })}>
                    {it.images.map((img) => (
                      <li key={img.id} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-mist-50 px-3 py-2 text-sm">
                        <span className="min-w-0 truncate">{img.name} <span className="text-charcoal-600">({kb(img.size)})</span></span>
                        <button type="button" className="shrink-0 font-semibold text-[#7A3522] underline underline-offset-2" aria-label={t('site.request.imagesRemove', { name: img.name })} onClick={() => void removeImage(it, img)}>{t('shopping.removeItem').replace(/ item$/i, '')}</button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {draft.items.length > 1 && (
                <div className="sm:col-span-2"><Button type="button" variant="ghost" onClick={() => void removeItem(it)}>{t('shopping.removeItem')}</Button></div>
              )}
            </fieldset>
          </Card>
        );
      })}
      <Button type="button" variant="secondary" disabled={draft.items.length >= MAX_ITEMS} onClick={() => setDraft((d) => ({ ...d, items: [...d.items, newItem()] }))}>+ {t('shopping.addItem')}</Button>
      <Card>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input name="neededBy" type="date" label={t('site.request.neededBy')} hint={t('site.request.neededByHint')} optional value={draft.neededBy ?? ''} onChange={(ev) => setDraft((d) => ({ ...d, neededBy: ev.target.value }))} />
          <CountrySelect name="destinationCountry" optional label={t('site.request.destination')} hint={t('site.request.destinationHint')} value={draft.destinationCountry ?? ''} onChange={(ev) => setDraft((d) => ({ ...d, destinationCountry: ev.target.value }))} />
          <div className="sm:col-span-2"><Textarea name="customerNotes" label={t('shopping.generalNotes')} optional maxLength={2000} value={draft.customerNotes} onChange={(ev) => setDraft((d) => ({ ...d, customerNotes: ev.target.value }))} /></div>
        </div>
      </Card>
      <NotShippableConfirm items={prohibited} destination={null} checked={acknowledged} onChange={setAcknowledged} />
      {error && <Alert tone="error">{error}</Alert>}
      <Button type="submit" className="px-8 py-3" disabled={prohibited.length > 0 && !acknowledged}>{session.state === 'in' ? t('site.request.send') : t('site.request.continueSignedOut')}</Button>
    </form>
  );
}
