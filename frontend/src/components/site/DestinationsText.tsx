'use client';

import { describeDestinations, fillDestinations } from '@rootslocker/shared';
import { useMemo } from 'react';
import { usePublicConfig } from '@/lib/public-config';

/** The supported destinations, named the same way on every page, from the live configuration. */
export function useDestinationsText() {
  const { config } = usePublicConfig();
  return useMemo(() => ({ text: describeDestinations(config.supportedCountries), fill: (copy: string) => fillDestinations(copy, config.supportedCountries) }), [config.supportedCountries]);
}

/** Plain text of the destinations list, or of `template` with {{destinations}} filled in. */
export function DestinationsText({ template }: { template?: string }) {
  const { text, fill } = useDestinationsText();
  return <>{template ? fill(template) : text}</>;
}
