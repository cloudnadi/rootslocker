import { STORAGE_POLICY, type PlatformConfig } from '@rootslocker/shared';
import { inrShort } from './format';

type StorageSettings = Pick<PlatformConfig, 'freeStorageDays' | 'storageFeePerDayInr'>;

/** The published rule, for text rendered at build time (FAQ structured data), before the live settings are known. */
const PUBLISHED: StorageSettings = { freeStorageDays: STORAGE_POLICY.freeDays, storageFeePerDayInr: STORAGE_POLICY.feePerDayInr };

/** Values for the {{storageDays}} and {{storageFee}} placeholders in page text. */
export function storageVars(c: StorageSettings = PUBLISHED) {
  return { storageDays: c.freeStorageDays, storageFee: inrShort(c.storageFeePerDayInr) };
}

/** Fills the storage placeholders and leaves any other placeholder alone. */
export function fillStorage(text: string, c?: StorageSettings): string {
  const v = storageVars(c);
  return text.replaceAll('{{storageDays}}', String(v.storageDays)).replaceAll('{{storageFee}}', v.storageFee);
}
