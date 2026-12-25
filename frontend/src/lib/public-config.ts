'use client';

import { DEFAULT_CONFIG, DEFAULT_GST_APPLY_TO, type CarrierConfig, type GstApplyTo, type PlatformConfig } from '@rootslocker/shared';
import { useEffect, useState } from 'react';
import { api } from './api';

/** The public subset of PlatformConfig served by GET /public/config. */
export type PublicConfig = Pick<
  PlatformConfig,
  | 'personalShoppingFeePct'
  | 'personalShopperPriceTolerancePct'
  | 'minimumServiceFeeInr'
  | 'handlingFeeInr'
  | 'packagingFeeInr'
  | 'repackFeeInr'
  | 'fragileProtectionPerItemInr'
  | 'conciergeFeeFromInr'
  | 'giftPackagingFromInr'
  | 'shippingHandlingFeePct'
  | 'shippingHandlingFeeMinInr'
  | 'serviceAvailability'
  | 'storagePolicyConfirmed'
  | 'quotationValidityDays'
  | 'freeStorageDays'
  | 'storageFeePerDayInr'
  | 'supportedCurrencies'
  | 'exchangeRates'
  | 'exchangeRatesUpdatedAt'
  | 'giftMinLeadDays'
  | 'couriers'
> & { invoicesEnabled: boolean; /** GST (%) on RootsLocker's fees, split equally into CGST and SGST. */ feeGstPct: number; /** What GST is charged on (Admin → GST). */ gstApplyTo: GstApplyTo; carriers: CarrierConfig[]; shipCheck: Pick<PlatformConfig['shipCheck'], 'whatsappNumber'>; business: Pick<PlatformConfig['business'], 'legalName' | 'registeredAddress' | 'grievanceOfficerName' | 'grievanceOfficerEmail'> };

/** Launch defaults, used only until the live configuration has loaded (static export). */
export const FALLBACK_CONFIG: PublicConfig = { ...DEFAULT_CONFIG, invoicesEnabled: false, feeGstPct: DEFAULT_CONFIG.gst.defaultRatePct, gstApplyTo: DEFAULT_GST_APPLY_TO, carriers: DEFAULT_CONFIG.carriers.filter((c) => c.enabled), business: { legalName: DEFAULT_CONFIG.business.legalName, registeredAddress: DEFAULT_CONFIG.business.registeredAddress, grievanceOfficerName: DEFAULT_CONFIG.business.grievanceOfficerName, grievanceOfficerEmail: DEFAULT_CONFIG.business.grievanceOfficerEmail } };

let cache: Promise<PublicConfig> | undefined;

/**
 * Fees, service availability and rate cards from the admin-editable configuration — the same
 * values the quotation engine charges. One request per page load, shared by all components.
 */
export function usePublicConfig() {
  const [state, setState] = useState<{ config: PublicConfig; loaded: boolean; error: boolean }>({ config: FALLBACK_CONFIG, loaded: false, error: false });
  useEffect(() => {
    let live = true;
    cache ??= api<PublicConfig>('/public/config', { realm: 'public' }).catch((err) => {
      cache = undefined;
      throw err;
    });
    cache
      .then((c) => live && setState({ config: { ...FALLBACK_CONFIG, ...c, serviceAvailability: { ...FALLBACK_CONFIG.serviceAvailability, ...c.serviceAvailability } }, loaded: true, error: false }))
      .catch(() => live && setState((s) => ({ ...s, loaded: true, error: true })));
    return () => {
      live = false;
    };
  }, []);
  return state;
}
