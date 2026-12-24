'use client';

import { usePublicConfig } from '@/lib/public-config';
import { fillStorage } from '@/lib/storage-policy';

/** Page text with the storage days and rate filled from the live configuration. */
export function StorageText({ template }: { template: string }) {
  const { config } = usePublicConfig();
  return <>{fillStorage(template, config)}</>;
}
