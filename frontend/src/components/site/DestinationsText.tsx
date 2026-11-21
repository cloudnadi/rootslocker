import { SUPPORTED_DESTINATION_CODES, describeDestinations, fillDestinations } from '@rootslocker/shared';

/** The supported destinations, named the same way on every page, from the one shared list. */
export function useDestinationsText() {
  return { text: describeDestinations(SUPPORTED_DESTINATION_CODES), fill: (copy: string) => fillDestinations(copy, SUPPORTED_DESTINATION_CODES) };
}

/** Plain text of the destinations list, or of `template` with {{destinations}} filled in. */
export function DestinationsText({ template }: { template?: string }) {
  const { text, fill } = useDestinationsText();
  return <>{template ? fill(template) : text}</>;
}
