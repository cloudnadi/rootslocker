'use client';

import { OCCASIONS, getCountry, type QuotationLine } from '@rootslocker/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useProfile } from '@/components/account/AccountShell';
import { HamperRequestForm } from '@/components/marketing/HamperRequestForm';
import { GiftCardPreview } from '@/components/account/GiftCardPreview';
import { OfferCode, OFFER_RETRY_CODES, type OfferSelection } from '@/components/account/OfferCode';
import type { PublicProduct } from '@/components/marketing/ProductGrid';
import { Alert, Button, Card, Checkbox, Input, LinkButton, Loading, PageHeader, Select, Textarea, cx } from '@/components/ui';
import { CountrySelect } from '@/components/ui/CountrySelect';
import { RestrictionNotice, type RestrictionInfo } from '@/components/ui/workflow';
import { t } from '@/i18n';
import { PHONE_INPUT } from '@/lib/phone';
import { api, ApiError, useApi } from '@/lib/api';
import { inr } from '@/lib/format';

type Preview =
  | { mode: 'LOCAL'; lines: QuotationLine[]; totalInr: number; deliveryDays: { min: number; max: number }; earliestDeliveryDate: string; giftMessageMaxLength: number }
  | { mode: 'INTERNATIONAL'; hamperTotalInr: number; shippingEstimateInr?: number; estimatedDays?: { min: number; max: number }; restrictions: RestrictionInfo; earliestDeliveryDate: string; giftMessageMaxLength: number };


function GiftForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { profile } = useProfile();
  const hampers = useApi<{ items: PublicProduct[] }>('/public/products?kind=HAMPER', 'public');
  /** The hamper asked for in the link (`?product=`), by slug or id. Resolved against the live list before it is used. */
  const requested = params.get('product') ?? '';
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [mode, setMode] = useState<'LOCAL' | 'INTERNATIONAL'>('LOCAL');
  const [country, setCountry] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [recipientName, setRecipientName] = useState('');
  const [message, setMessage] = useState('');
  const [senderName, setSenderName] = useState(profile.fullName.split(' ')[0] ?? '');
  const [occasion, setOccasion] = useState('');
  const [ack, setAck] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [offer, setOffer] = useState<OfferSelection>({});
  const [offerKey, setOfferKey] = useState(0);

  const available = useMemo(() => (hampers.data?.items ?? []).filter((h) => h.availability !== 'OUT_OF_STOCK'), [hampers.data]);
  const product = available.find((h) => h.id === productId);
  // Pick the hamper once the live list is in: the one the link asked for (slug, or id from older links), else the first.
  // Never the link's value as such: a pre-rendered page can carry an id from an older copy of the catalogue.
  useEffect(() => {
    if (!productId && available[0]) setProductId((available.find((h) => h.slug === requested || h.id === requested) ?? available[0]).id);
  }, [available, productId, requested]);
  useEffect(() => {
    if (product?.localDelivery === false) setMode('INTERNATIONAL');
    if (product?.internationalDelivery === false) setMode('LOCAL');
  }, [product]);

  const destination = mode === 'LOCAL' ? 'IN' : country;
  useEffect(() => {
    if (!productId) return;
    setPreview(undefined);
    api<Preview>('/public/gift-quote', { realm: 'public', body: { productId, quantity, mode, country: mode === 'INTERNATIONAL' && country ? country : undefined } })
      .then(setPreview)
      .catch((e) => setError(e instanceof ApiError ? e.message : t('common.errorGeneric')));
  }, [productId, quantity, mode, country]);

  if (hampers.loading) return <Loading />;
  // No ready-made hampers yet: the same custom-hamper request as the public page, with the account's details filled in.
  if (!available.length || params.get('custom') === '1') {
    return (
      <>
        <PageHeader title={t('gifts.custom.title')} />
        {!available.length && <div className="mb-4"><Alert tone="info">{t('gifts.comingSoon')}</Alert></div>}
        <HamperRequestForm defaults={{ name: profile.fullName, email: profile.email }} />
        {available.length > 0 && <p className="mt-4 text-sm"><LinkButton href="/account/gifts/new/" variant="secondary">{t('gifts.account.backToHampers')}</LinkButton></p>}
      </>
    );
  }

  const info = getCountry(destination || 'IN');
  const warnings = preview?.mode === 'INTERNATIONAL' && country ? preview.restrictions : undefined;
  const blocked = warnings && !warnings.canProceed;
  const needsAck = !!warnings?.warningKeys.length;
  const max = preview?.giftMessageMaxLength ?? 300;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => (f.get(k) ? String(f.get(k)) : undefined);
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<{ giftOrder?: { id: string }; requiresAcknowledgement?: boolean }>('/me/gift-orders', {
        body: {
          productId,
          quantity,
          mode,
          recipient: {
            name: recipientName,
            phone: get('phone'),
            email: get('email'),
            line1: get('line1'),
            line2: get('line2'),
            city: get('city'),
            region: get('region') ?? '',
            postalCode: get('postalCode'),
            country: destination,
          },
          occasion: occasion || undefined,
          giftMessage: message || undefined,
          senderName,
          hidePrices: f.get('hidePrices') === 'on',
          preferredDeliveryDate: get('date'),
          specialInstructions: get('instructions'),
          acknowledgeWarnings: ack,
          confirm: true,
          expectedTotalInr: preview?.mode === 'LOCAL' ? preview.totalInr : undefined,
          // Delivery within India is paid now, so a discount code applies here (abroad, it applies to the quotation).
          ...(mode === 'LOCAL' && offer.offerCode ? { offerCode: offer.offerCode } : {}),
          ...(mode === 'LOCAL' && offer.expectedDiscountInr !== undefined ? { expectedDiscountInr: offer.expectedDiscountInr } : {}),
          ...(mode === 'LOCAL' && offer.creditInr ? { creditInr: offer.creditInr } : {}),
        },
      });
      if (res.giftOrder) router.push(`/account/gifts/view/?id=${res.giftOrder.id}&created=1`);
      else setError(t('gifts.account.acknowledge'));
    } catch (err) {
      setError(err instanceof ApiError ? [err.message, ...(err.details ?? []).map((d) => `${d.path}: ${d.message}`)].join(' — ') : t('common.errorGeneric'));
      // The offer changed or no longer applies (used up, ended, already used on another order): reload the offer box
      // without the code, so the customer sees what applies now and can confirm again instead of retrying the same code.
      if (err instanceof ApiError && OFFER_RETRY_CODES.has(err.code)) { setOffer({}); setOfferKey((k) => k + 1); }
    } finally {
      setBusy(false);
    }
  }

  const modeButton = (m: 'LOCAL' | 'INTERNATIONAL', title: string, hint: string, disabled: boolean) => (
    <label className={cx('flex cursor-pointer flex-col rounded-2xl border-2 p-4', mode === m ? 'border-charcoal-900 bg-mist-100' : 'border-charcoal-900/15 bg-white', disabled && 'cursor-not-allowed opacity-50')}>
      <span className="flex items-center gap-2 font-bold">
        <input type="radio" name="mode" value={m} checked={mode === m} disabled={disabled} onChange={() => setMode(m)} className="accent-charcoal-900" />
        {title}
      </span>
      <span className="mt-1 text-xs text-charcoal-600">{hint}</span>
    </label>
  );

  return (
    <>
      <PageHeader title={t('gifts.account.formTitle')} actions={<LinkButton href="/account/gifts/new/?custom=1" variant="secondary">{t('gifts.account.customLink')}</LinkButton>} />
      <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card>
            <div className="grid gap-4 sm:grid-cols-[1fr_120px]">
              <Select label={t('gifts.account.hamper')} value={productId} onChange={(e) => setProductId(e.target.value)} required>
                {available.map((h) => <option key={h.id} value={h.id}>{h.name} — {inr(h.priceInr)}</option>)}
              </Select>
              <Input label={t('gifts.account.quantity')} type="number" min={1} max={20} value={quantity} onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))} />
            </div>
            {product?.hamperContents?.length ? (
              <p className="mt-3 text-sm text-charcoal-600">{t('gifts.whatsInside')} {product.hamperContents.map((c) => c.name).join(' · ')}</p>
            ) : null}
          </Card>

          <Card>
            <fieldset>
              <legend className="mb-3 text-lg font-bold">{t('gifts.account.deliveryTitle')}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {modeButton('LOCAL', `🇮🇳 ${t('gifts.account.modeLocal')}`, t('gifts.account.modeLocalHint'), product?.localDelivery === false)}
                {modeButton('INTERNATIONAL', `🌍 ${t('gifts.account.modeIntl')}`, t('gifts.account.modeIntlHint'), product?.internationalDelivery === false)}
              </div>
            </fieldset>
          </Card>

          <Card>
            <fieldset className="grid gap-4 sm:grid-cols-2">
              <legend className="mb-4 text-lg font-bold">{t('gifts.account.recipientTitle')}</legend>
              <Input label={t('gifts.account.recipientName')} value={recipientName} onChange={(e) => setRecipientName(e.target.value)} required maxLength={120} autoComplete="off" />
              <Input name="phone" {...PHONE_INPUT} label={t('gifts.account.recipientPhone')} required placeholder={info?.phonePrefix ? `${info.phonePrefix} …` : PHONE_INPUT.placeholder} autoComplete="off" />
              {mode === 'INTERNATIONAL' ? (
                <CountrySelect label={t('profile.addressFields.country')} value={country} onChange={(e) => setCountry(e.target.value)} required />
              ) : (
                <Input label={t('profile.addressFields.country')} value="India" readOnly />
              )}
              <Input name="email" type="email" label={t('gifts.account.recipientEmail')} optional autoComplete="off" />
              <div className="sm:col-span-2"><Input name="line1" label={t('profile.addressFields.line1')} required autoComplete="off" /></div>
              <div className="sm:col-span-2"><Input name="line2" label={t('profile.addressFields.line2')} optional autoComplete="off" /></div>
              <Input name="city" label={t('profile.addressFields.city')} required autoComplete="off" />
              <Input name="region" label={info?.regionLabel ?? t('profile.addressFields.region')} optional autoComplete="off" />
              <Input name="postalCode" label={info?.postalCodeLabel ?? t('profile.addressFields.postalCode')} required autoComplete="off" />
              {preview && (
                <Input name="date" type="date" min={preview.earliestDeliveryDate} label={t('gifts.account.date')} hint={t('gifts.account.dateHint', { date: preview.earliestDeliveryDate })} optional />
              )}
              <div className="sm:col-span-2"><Textarea name="instructions" label={t('gifts.account.instructions')} optional rows={2} maxLength={500} /></div>
            </fieldset>
          </Card>

          <Card>
            <fieldset className="grid gap-4 sm:grid-cols-2">
              <legend className="mb-4 text-lg font-bold">{t('gifts.account.messageTitle')}</legend>
              <Select label={t('gifts.account.occasion')} value={occasion} onChange={(e) => setOccasion(e.target.value)} optional>
                <option value="">—</option>
                {OCCASIONS.map((o) => <option key={o} value={o}>{t(`gifts.occasions.${o}`)}</option>)}
              </Select>
              <Input label={t('gifts.account.senderName')} value={senderName} onChange={(e) => setSenderName(e.target.value)} required maxLength={120} />
              <div className="sm:col-span-2">
                <Textarea label={t('gifts.account.message')} value={message} onChange={(e) => setMessage(e.target.value.slice(0, max))} optional rows={3} hint={t('gifts.account.messageHint', { count: message.length, max })} />
              </div>
              <div className="sm:col-span-2"><Checkbox name="hidePrices" defaultChecked label={t('gifts.account.hidePrices')} /></div>
            </fieldset>
          </Card>
        </div>

        <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
          <GiftCardPreview to={recipientName} message={message} from={senderName} occasion={occasion ? t(`gifts.occasions.${occasion}`) : undefined} />
          <Card>
            <h2 className="mb-3 font-bold">{t('gifts.account.summary')}</h2>
            {!preview ? <Loading /> : preview.mode === 'LOCAL' ? (
              <>
                <ul className="space-y-1 text-sm">
                  {preview.lines.map((l) => <li key={l.label} className="flex justify-between"><span>{l.label}</span><span>{inr(l.amount)}</span></li>)}
                </ul>
                <p className="mt-3 flex justify-between border-t border-charcoal-900/10 pt-3 text-lg font-bold"><span>{t('common.total')}</span><span data-testid="gift-total">{inr(preview.totalInr)}</span></p>
                <p className="mt-2 text-xs text-charcoal-600">{t('gifts.account.deliveryDays', preview.deliveryDays)}</p>
                {productId && <div className="mt-4"><OfferCode key={offerKey} context={{ type: 'GIFT', productId, quantity }} onChange={setOffer} /></div>}
              </>
            ) : (
              <>
                <p className="flex justify-between text-sm"><span>{t('gifts.account.hamperTotal')}</span><span>{inr(preview.hamperTotalInr)}</span></p>
                <p className="mt-1 flex justify-between text-sm">
                  <span>{t('gifts.account.shippingEstimate')}</span>
                  <span>{country ? (preview.shippingEstimateInr ? inr(preview.shippingEstimateInr) : t('shipments.noEstimate').split(' — ')[0]) : '—'}</span>
                </p>
                <Alert tone="info">{t('gifts.account.quoteNote')}</Alert>
                {warnings && <div className="mt-3"><RestrictionNotice restrictions={warnings} /></div>}
                {needsAck && !blocked && <div className="mt-3"><Checkbox label={t('gifts.account.acknowledge')} checked={ack} onChange={(e) => setAck(e.target.checked)} /></div>}
              </>
            )}
            {error && <div className="mt-3"><Alert tone="error">{error}</Alert></div>}
            <Button type="submit" className="mt-4 w-full" loading={busy} disabled={!preview || blocked || (needsAck && !ack) || (mode === 'INTERNATIONAL' && !country)}>
              {preview?.mode === 'LOCAL' ? t('gifts.account.confirmLocal', { total: inr(offer.preview?.payableInr ?? preview.totalInr) }) : t('gifts.account.confirmIntl')}
            </Button>
          </Card>
        </div>
      </form>
    </>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><GiftForm /></Suspense>;
}
