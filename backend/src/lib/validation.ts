import { z, type ZodTypeAny } from 'zod';
import { CURRENCIES, isInternationalPhone, PHONE_FORMAT_HINT } from '@rootslocker/shared';
import { badRequest } from './errors';

export function parse<T extends ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw badRequest(
      'Some fields are invalid',
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return result.data;
}

/**
 * `.partial()` for updates. In zod 4 a `.default()` also fills keys an update leaves out, which
 * would overwrite stored values, so defaults are removed before the fields are made optional.
 */
export function partialUpdate<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  const shape = Object.fromEntries(Object.entries(schema.shape).map(([key, field]) => [key, field instanceof z.ZodDefault ? field.removeDefault() : field]));
  return z.object(shape).partial() as unknown as ReturnType<z.ZodObject<T>['partial']>;
}

/** Plain text, trimmed, no control characters. Output encoding is done by the UI (React). */
export const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    // eslint-disable-next-line no-control-regex
    .refine((s) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(s), 'Contains invalid characters');

export const requiredText = (max: number) => text(max).pipe(z.string().min(1, 'Required'));

export const httpUrl = z
  .string()
  .trim()
  .max(2000)
  .url()
  .refine((u) => /^https?:\/\//i.test(u), 'Only http(s) links are allowed');

export const currency = z.enum(CURRENCIES);
export const money = z.object({ amount: z.number().int().nonnegative().max(1e12), currency });
export const countryCode = z
  .string()
  .trim()
  .length(2)
  .transform((s) => s.toUpperCase());
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'Expected a date');
export const dimensions = z.object({
  lengthCm: z.number().positive().max(500),
  widthCm: z.number().positive().max(500),
  heightCm: z.number().positive().max(500),
});
/** A phone number must include its country code (+91 …): see isInternationalPhone. */
export const phone = z.string().trim().max(25).refine(isInternationalPhone, PHONE_FORMAT_HINT);
/** A phone number that may be left empty; an empty value clears a saved one. */
export const optionalPhone = z.string().trim().max(25).refine((v) => !v || isInternationalPhone(v), PHONE_FORMAT_HINT);
