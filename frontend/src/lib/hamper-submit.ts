import { countryLabel } from '@rootslocker/shared';
import { t } from '@/i18n';
import { buildHamperRequestMessage, type HamperRequest } from './hamper-request';

type Call = (path: string, opts: { realm?: 'public'; body: unknown }) => Promise<unknown>;

export type HamperSubmitResult =
  | { kind: 'account'; giftOrderId: string }
  | { kind: 'public'; ref: string; acknowledged: boolean };

/**
 * Sends the "Request a hamper" form.
 *  - Signed in: a gift order in status REQUESTED, so the customer can follow it under My gifts (POST /me/gift-orders/custom-request).
 *  - Signed out: the public contact message, as before (POST /public/contact), with the honeypot and bot-check token.
 */
export async function submitHamperRequest(
  call: Call,
  v: { signedIn: boolean; values: HamperRequest; hamperName?: string; honeypot?: string; captchaToken?: string },
): Promise<HamperSubmitResult> {
  const { values: r } = v;
  if (v.signedIn) {
    const res = (await call('/me/gift-orders/custom-request', {
      body: {
        occasion: r.occasion,
        // A ready-made hamper has its own price; only a custom one carries a budget.
        budget: r.hamper ? undefined : { amount: Number(r.budget), currency: r.currency },
        hamperName: r.hamper ? v.hamperName ?? r.hamper : undefined,
        recipient: {
          name: r.recipientName.trim(), phone: r.recipientPhone.trim(), line1: r.line1.trim(), line2: r.line2.trim() || undefined,
          city: r.city.trim(), region: r.region.trim(), postalCode: r.postalCode.trim(), country: r.recipientCountry,
        },
        preferredDeliveryDate: r.deliveryDate,
        details: r.message.trim() || undefined,
        giftMessage: r.cardMessage.trim() || undefined,
        senderName: r.name.trim(),
        consent: true,
      },
    })) as { giftOrder: { id: string } };
    return { kind: 'account', giftOrderId: res.giftOrder.id };
  }
  const message = buildHamperRequestMessage(r, { occasion: t(`gifts.occasions.${r.occasion}`), recipientCountry: countryLabel(r.recipientCountry), hamper: v.hamperName });
  const res = (await call('/public/contact', {
    realm: 'public',
    body: { name: r.name.trim(), email: r.email.trim(), topic: 'gift-hampers', subject: t('gifts.custom.subject'), message, website: v.honeypot, captchaToken: v.captchaToken },
  })) as { ticketNumber: string; acknowledgementSent?: boolean };
  return { kind: 'public', ref: res.ticketNumber, acknowledged: !!res.acknowledgementSent };
}
