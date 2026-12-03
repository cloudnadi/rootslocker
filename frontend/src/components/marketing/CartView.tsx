'use client';

import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, EmptyState, LinkButton } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { authClient } from '@/lib/auth/client';
import { useCart } from '@/lib/cart';
import { inr } from '@/lib/format';
import { OfferCode, OFFER_RETRY_CODES, type OfferSelection } from '@/components/account/OfferCode';

export function CartView() {
  const cart = useCart();
  const [signedIn, setSignedIn] = useState<boolean>();
  const [warnings, setWarnings] = useState<string[]>([]);
  const [ack, setAck] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [offer, setOffer] = useState<OfferSelection>({});
  const [offerKey, setOfferKey] = useState(0);

  useEffect(() => {
    authClient('customer').currentSession().then((s) => setSignedIn(!!s));
  }, []);

  if (done) return <Alert tone="success">{t('shop.orderPlaced', { order: done })} <a className="font-semibold underline" href="/account/payments/">{t('account.nav.payments')}</a></Alert>;
  if (!cart.lines.length) return <EmptyState title={t('shop.cartEmpty')} action={<LinkButton href="/shop/">{t('shop.title')}</LinkButton>} />;

  async function checkout() {
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<{ requiresAcknowledgement?: boolean; warningKeys?: string[]; order?: { orderNumber: string } }>('/me/store-orders', {
        body: {
          items: cart.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
          acknowledgeWarnings: ack,
          confirm: true,
          ...(offer.offerCode ? { offerCode: offer.offerCode } : {}),
          ...(offer.expectedDiscountInr !== undefined ? { expectedDiscountInr: offer.expectedDiscountInr } : {}),
          ...(offer.creditInr ? { creditInr: offer.creditInr } : {}),
        },
      });
      if (res.requiresAcknowledgement) setWarnings(res.warningKeys ?? []);
      else if (res.order) {
        cart.clear();
        setDone(res.order.orderNumber);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.errorGeneric'));
      // The offer changed or no longer applies (used up, ended, already used on another order): reload the offer box
      // without the code, so the customer sees what applies now and can confirm again instead of retrying the same code.
      if (err instanceof ApiError && OFFER_RETRY_CODES.has(err.code)) { setOffer({}); setOfferKey((k) => k + 1); }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <ul className="divide-y divide-charcoal-900/10 rounded-2xl border border-charcoal-900/10 bg-white">
        {cart.lines.map((l) => (
          <li key={l.productId} className="flex flex-wrap items-center justify-between gap-4 p-4">
            <span className="font-semibold">{l.name}</span>
            <span className="flex items-center gap-3">
              <label className="sr-only" htmlFor={`qty-${l.productId}`}>Quantity</label>
              <input id={`qty-${l.productId}`} type="number" min={0} max={50} value={l.quantity} onChange={(e) => cart.setQuantity(l.productId, Number(e.target.value))} className="w-20 rounded-lg border border-charcoal-900/20 px-2 py-1" />
              <span className="w-28 text-right font-bold">{inr(l.priceInr * l.quantity)}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-right text-xl font-bold">{t('common.total')}: {inr(cart.totalInr)}</p>
      {signedIn && <OfferCode key={offerKey} context={{ type: 'STORE_ORDER', items: cart.lines.filter((l) => l.quantity > 0).map((l) => ({ productId: l.productId, quantity: l.quantity })) }} onChange={setOffer} />}
      <p className="text-sm text-charcoal-600">{t('shop.storeNote')}</p>
      {warnings.length > 0 && (
        <Alert tone="warning" title={t('shop.restrictions')}>
          <ul className="list-disc pl-5">{warnings.map((w) => <li key={w}>{t(w)}</li>)}</ul>
          <div className="mt-3"><Checkbox label={t('shop.acknowledge')} checked={ack} onChange={(e) => setAck(e.target.checked)} /></div>
        </Alert>
      )}
      {error && <Alert tone="error">{error}</Alert>}
      {signedIn === false ? (
        <LinkButton href="/login/?next=/shop/cart/">{t('shop.signInToOrder')}</LinkButton>
      ) : (
        <Button onClick={checkout} loading={busy} disabled={warnings.length > 0 && !ack}>{t('shop.checkout')}</Button>
      )}
    </div>
  );
}
