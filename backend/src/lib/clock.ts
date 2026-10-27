export interface Clock {
  now(): Date;
}
export const systemClock: Clock = { now: () => new Date() };
export const isoNow = (clock: Clock = systemClock) => clock.now().toISOString();
export const addDays = (d: Date, days: number) => new Date(d.getTime() + days * 86_400_000);
