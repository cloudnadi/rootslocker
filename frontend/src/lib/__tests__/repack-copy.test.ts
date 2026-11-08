import { describe, expect, it } from 'vitest';
import { gramsText, shippingEffectText, weightEffectText, weightRangeText } from '../repack-copy';

describe('repacking wording', () => {
  it('writes grams and kilograms', () => {
    expect(gramsText(80)).toBe('80 g');
    expect(gramsText(-240)).toBe('240 g');
    expect(gramsText(1000)).toBe('1 kg');
    expect(gramsText(1200)).toBe('1.2 kg');
    expect(gramsText(1250)).toBe('1.25 kg');
    expect(gramsText(10_000)).toBe('10 kg');
  });

  it('says a lighter parcel "may" be lighter, as a range', () => {
    expect(weightEffectText({ min: -240, max: -80 })).toBe('May make the parcel lighter by about 80 g to 240 g.');
    expect(weightEffectText({ min: -100, max: -100 })).toBe('May make the parcel lighter by about 100 g.');
  });
  it('says added weight is added, and per item for protection', () => {
    expect(weightEffectText({ min: 150, max: 150 })).toBe('Adds about 150 g to the weight.');
    expect(weightEffectText({ min: 150, max: 150 }, { perItem: true })).toBe('Adds about 150 g to the weight for each protected item.');
  });
  it('shows a mixed effect with signs', () => {
    expect(weightEffectText({ min: -140, max: 20 })).toBe('May change the weight by −140 g to +20 g.');
  });
  it('is honest when the weight is unknown or there is no change', () => {
    expect(weightEffectText({ min: 0, max: 0 })).toBe('No change in weight expected.');
    expect(weightEffectText({ min: 0, max: 0 }, { weightKnown: false })).toBe('We cannot estimate the weight change until your items are weighed.');
  });

  it('words the shipping effect as an estimate', () => {
    expect(shippingEffectText({ min: -40_000, max: -40_000 })).toBe('The estimated shipping may be about ₹400 lower.');
    expect(shippingEffectText({ min: -80_000, max: -40_000 })).toBe('The estimated shipping may be about ₹400 to ₹800 lower.');
    expect(shippingEffectText({ min: 0, max: 40_000 })).toBe('The estimated shipping may be about ₹0 to ₹400 higher.');
    expect(shippingEffectText({ min: -40_000, max: 40_000 })).toBe('The estimated shipping may change by −₹400 to +₹400.');
    expect(shippingEffectText({ min: 0, max: 0 })).toBe('Unlikely to change the estimated shipping price.');
    expect(shippingEffectText(undefined)).toBe('There is no shipping estimate for this route yet.');
  });

  it('shows an estimated weight with the choices', () => {
    expect(weightRangeText({ min: 2060, max: 2220 })).toBe('about 2.06 kg to 2.22 kg');
    expect(weightRangeText({ min: 2100, max: 2100 })).toBe('about 2.1 kg');
    expect(weightRangeText({ min: 900, max: 950 })).toBe('about 900 g to 950 g');
  });
});
