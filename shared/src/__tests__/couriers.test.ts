import { describe, expect, it } from 'vitest';
import { DEFAULT_COURIERS, courierTrackingUrl, findCourier } from '../couriers';

describe('courier master data helpers', () => {
  const couriers = [...DEFAULT_COURIERS, { code: 'SPEED', name: 'Speed Couriers', enabled: true, trackingUrl: 'https://t.example.com/{{tracking}}' }];
  it('finds a courier by code or by name, ignoring case', () => {
    expect(findCourier(couriers, 'BLUE_DART')?.name).toBe('Blue Dart');
    expect(findCourier(couriers, 'blue dart')?.code).toBe('BLUE_DART');
    expect(findCourier(couriers, 'Flipkart/Ekart')?.code).toBe('FLIPKART_EKART');
    expect(findCourier(couriers, 'Pigeon Post')).toBeUndefined();
    expect(findCourier(couriers, undefined)).toBeUndefined();
  });
  it('builds a tracking link only when the courier has a page and there is a tracking number', () => {
    const speed = findCourier(couriers, 'SPEED');
    expect(courierTrackingUrl(speed, 'AB 123/9')).toBe('https://t.example.com/AB%20123%2F9');
    expect(courierTrackingUrl(speed, '   ')).toBeUndefined();
    expect(courierTrackingUrl(speed, undefined)).toBeUndefined();
    expect(courierTrackingUrl(findCourier(couriers, 'DTDC'), '123')).toBeUndefined();
    expect(courierTrackingUrl(undefined, '123')).toBeUndefined();
  });
  it('ships the eight original couriers, each with a unique code', () => {
    expect(DEFAULT_COURIERS.map((c) => c.name)).toEqual(['Delhivery', 'Blue Dart', 'DTDC', 'Ecom Express', 'India Post', 'Amazon', 'Flipkart/Ekart', 'Other']);
    expect(new Set(DEFAULT_COURIERS.map((c) => c.code)).size).toBe(8);
    expect(DEFAULT_COURIERS.every((c) => /^[A-Z0-9_]+$/.test(c.code))).toBe(true);
  });
});
