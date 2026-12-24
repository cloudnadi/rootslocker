/**
 * The storage rule, written once for every page. {{storageDays}} and {{storageFee}} are filled from the platform
 * configuration (see lib/storage-policy.ts), so never type the numbers into page text.
 */
export const STORAGE_RULE =
  'Each item is stored free for {{storageDays}} days from the day we receive it. After that, storage is {{storageFee}} per day for your whole locker, however many items are in it. We email you before the free period ends.';

export const STORAGE_SUMMARY = 'Free for {{storageDays}} days per item, then {{storageFee}} per day for your whole locker';
