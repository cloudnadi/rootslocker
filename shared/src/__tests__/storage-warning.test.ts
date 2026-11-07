import { describe, expect, it } from 'vitest';
import { storageWarning } from '../item-display';

const at = (iso: string) => new Date(iso);

describe('storageWarning', () => {
  const deadline = '2026-09-11T12:00:00.000Z';
  it('is quiet until 7 calendar days before the end', () => {
    expect(storageWarning(deadline, at('2026-09-01T09:00:00Z'))).toBeUndefined(); // 10 days
    expect(storageWarning(deadline, at('2026-09-03T09:00:00Z'))).toBeUndefined(); // 8 days
  });
  it('warns from 7 days: "soon", then "urgent" on the last day and the day before', () => {
    expect(storageWarning(deadline, at('2026-09-04T09:00:00Z'))).toEqual({ level: 'soon', daysLeft: 7 });
    expect(storageWarning(deadline, at('2026-09-09T09:00:00Z'))).toEqual({ level: 'soon', daysLeft: 2 });
    expect(storageWarning(deadline, at('2026-09-10T09:00:00Z'))).toEqual({ level: 'urgent', daysLeft: 1 });
    expect(storageWarning(deadline, at('2026-09-11T09:00:00Z'))).toEqual({ level: 'urgent', daysLeft: 0 });
  });
  it('says so once the free period is over', () => {
    expect(storageWarning(deadline, at('2026-09-11T13:00:00Z'))).toMatchObject({ level: 'ended' });
    expect(storageWarning(deadline, at('2026-10-30T00:00:00Z'))).toMatchObject({ level: 'ended' });
  });
  it('ignores a missing or invalid deadline', () => {
    expect(storageWarning(undefined)).toBeUndefined();
    expect(storageWarning('soon')).toBeUndefined();
  });
});
