import { PHONE_FORMAT_HINT } from '@rootslocker/shared';

/**
 * Props for every phone input: the browser rejects a number without a leading "+" and country code, and the hint says how
 * to write it. The server checks the same rule (isInternationalPhone), so the two never disagree.
 * The pattern has no character class on purpose: browsers parse the attribute in a mode where ( ) and - are special inside one.
 */
export const PHONE_INPUT = {
  type: 'tel' as const,
  pattern: '\\+(?:[0-9]|\\s|\\(|\\)|-){7,24}',
  title: PHONE_FORMAT_HINT,
  hint: PHONE_FORMAT_HINT,
  placeholder: '+91 98470 12345',
  autoComplete: 'tel',
};
