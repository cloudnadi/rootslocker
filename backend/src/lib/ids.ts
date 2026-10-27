import { randomBytes } from 'node:crypto';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Time-sortable, URL-safe 26-char identifier (ULID-compatible alphabet). */
export function newId(now = Date.now()): string {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const bytes = randomBytes(16);
  let rand = '';
  for (let i = 0; i < 16; i++) rand += CROCKFORD[bytes[i]! % 32];
  return time + rand;
}

/** Short human reference such as "SR-7K3M9Q". Not guaranteed unique on its own — combine with ids. */
export function humanRef(prefix: string): string {
  const bytes = randomBytes(6);
  let s = '';
  for (let i = 0; i < 6; i++) s += CROCKFORD[bytes[i]! % 32];
  return `${prefix}-${s}`;
}

export function formatLockerId(sequence: number): string {
  return `ROOTS-${String(sequence).padStart(6, '0')}`;
}

export const LOCKER_ID_PATTERN = /^ROOTS-\d{6,}$/;
