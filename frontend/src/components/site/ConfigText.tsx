'use client';

import { usePublicConfig } from '@/lib/public-config';
import { fillConfig } from '@/lib/config-text';

/** Page text with its fees and policy numbers filled from the live configuration. */
export function ConfigText({ template }: { template: string }) {
  const { config } = usePublicConfig();
  return <>{fillConfig(template, config)}</>;
}
