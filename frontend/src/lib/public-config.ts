'use client';

import { DEFAULT_CONFIG, type CarrierConfig, type PlatformConfig } from '@rootslocker/shared';
import { useEffect, useState } from 'react';
import { api } from './api';
import { BUILD_SUPPORTED_COUNTRIES } from './destinations';

/** The public subset of PlatformConfig served by GET /public/config. */
export type PublicConfig = Pick<
  PlatformConfig,
  | 'personalShoppingFeePct'
  | 'minimumServiceFeeInr'
  | 'handlingFeeInr'
  | 'packagingFeeInr'
  | 'repackFeeInr'
  | 'conciergeFeeFromInr'
  | 'giftPackagingFromInr'
  | 'shippingHandlingFeePct'
  | 'shippingHandlingFeeMinInr'
  | 'serviceAvailability'
  | 'storagePolicyConfirmed'
  | 'freeStorageDays'
  | 'storageFeePerDayInr'
  | 'supportedCountries'
  | 'supportedCurrencies'
  | 'exchangeRates'
  | 'exchangeRatesUpdatedAt'
  | 'giftMinLeadDays'
  | 'couriers'
> & { invoicesEnabled: boolean; carriers: CarrierConfig[]; shipCheck: Pick<PlatformConfig['shipCheck'], 'whatsappNumber'>; business: Pick<PlatformConfig['business'], 'legalName' | 'registeredAddress'> };

/** Launch defaults, used only until the live configuration has loaded (static export). */
export const FALLBACK_CONFIG: PublicConfig = { ...DEFAULT_CONFIG, supportedCountries: BUILD_SUPPORTED_COUNTRIES, invoicesEnabled: false, carriers: [], business: { legalName: DEFAULT_CONFIG.business.legalName, registeredAddress: DEFAULT_CONFIG.business.registeredAddress } };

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
