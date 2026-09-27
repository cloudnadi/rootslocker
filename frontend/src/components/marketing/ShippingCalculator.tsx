'use client';

import { COUNTRIES } from '@rootslocker/shared';
import { useState } from 'react';
import { Alert, Button, Card, Input, Select } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useCountry } from '@/lib/country';
import { inr } from '@/lib/format';

interface Option { carrierName: string; amountInr: number; estimatedDays: { min: number; max: number }; chargeableWeightGrams: number }

export function ShippingCalculator() {
  const { country, setCountry } = useCountry();
  const [kg, setKg] = useState('1');
  const [options, setOptions] = useState<Option[] | null>(null);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(undefined);
    try {
      const res = await api<{ options: Option[] }>('/public/shipping-estimate', { realm: 'public', body: { weightGrams: Math.round(Number(kg) * 1000), country } });
      setOptions(res.options);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.errorGeneric'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card>
      <h2 className="text-xl font-bold">{t('shippingPage.calculatorTitle')}</h2>
      <form onSubmit={submit} className="mt-4 grid gap-4 sm:grid-cols-3 sm:items-end">
        <Select label={t('common.selectCountry')} value={country} onChange={(e) => setCountry(e.target.value)}>
          {COUNTRIES.filter((c) => c.code !== 'IN').map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </Select>
        <Input label={t('shippingPage.weightLabel')} type="number" min="0.1" max="100" step="0.1" value={kg} onChange={(e) => setKg(e.target.value)} required />
        <Button type="submit" loading={loading}>{t('shippingPage.estimate')}</Button>
      </form>
      <div className="mt-6 space-y-3" aria-live="polite">
        {error && <Alert tone="error">{error}</Alert>}
        {options && !options.length && <Alert>{t('shippingPage.noEstimate')}</Alert>}
        {options?.map((o) => (
          <div key={o.carrierName} className="flex items-center justify-between rounded-xl bg-ivory-100 px-4 py-3">
            <div>
              <p className="font-semibold">{o.carrierName}</p>
              <p className="text-xs text-charcoal-600">{t('shipments.etaValue', { min: o.estimatedDays.min, max: o.estimatedDays.max })}</p>
            </div>
            <p className="text-lg font-bold">{inr(o.amountInr)}</p>
          </div>
        ))}
        {options && <p className="text-xs text-charcoal-600">{t('shipping.estimate.disclaimer')}</p>}
      </div>
    </Card>
  );
}
