'use client';

import type { RepackOption, RepackPreview, RepackSelection } from '@rootslocker/shared';
import { Checkbox, cx } from '@/components/ui';
import { t } from '@/i18n';
import { inrShort } from '@/lib/format';
import { shippingEffectText, weightEffectText } from '@/lib/repack-copy';

export interface RepackItem {
  id: string;
  productName: string;
}

/** What each option costs (from the pricing configuration) and how it may change weight and the shipping estimate. */
export function RepackOptions({ preview, items, selection, weightKnown, onChange }: {
  preview: RepackPreview;
  items: RepackItem[];
  selection: RepackSelection;
  weightKnown: boolean;
  onChange: (next: RepackSelection) => void;
}) {
  const on: Record<RepackOption, boolean> = {
    REMOVE_SELLER_BOXES: selection.removeSellerBoxes,
    FRAGILE_PROTECTION: selection.fragileItemIds.length > 0,
    GIFT_PREPARATION: selection.giftPreparation,
  };

  function toggle(o: RepackOption, checked: boolean) {
    if (o === 'REMOVE_SELLER_BOXES') onChange({ ...selection, removeSellerBoxes: checked });
    else if (o === 'GIFT_PREPARATION') onChange({ ...selection, giftPreparation: checked });
    else {
      // Start from the items the locker already marks as fragile; with none marked, from every item of a small shipment.
      const start = preview.fragileSuggestedItemIds.length ? preview.fragileSuggestedItemIds : items.length <= 3 ? items.map((i) => i.id) : items.slice(0, 1).map((i) => i.id);
      onChange({ ...selection, fragileItemIds: checked ? start : [] });
    }
  }

  const price = (o: (typeof preview.options)[number]) => t(o.perItem ? 'shipments.repackOptions.pricePerItem' : o.from ? 'shipments.repackOptions.priceFrom' : 'shipments.repackOptions.pricePerShipment', { price: inrShort(o.feeInr) });

  return (
    <fieldset className="space-y-3" data-testid="repack-options">
      <legend className="text-sm font-semibold text-charcoal-900">{t('shipments.repackOptions.title')}</legend>
      <p className="text-xs text-charcoal-600">{t('shipments.repackOptions.intro')}</p>
      <ul className="space-y-3">
        {preview.options.map((o) => (
          <li key={o.option} data-testid={`repack-${o.option}`} className={cx('rounded-2xl border p-4', on[o.option] ? 'border-navy-800 bg-mist-50' : 'border-charcoal-900/10 bg-white')}>
            <Checkbox
              label={<span className="flex flex-wrap items-baseline gap-x-3"><span className="font-semibold">{t(`shipments.repackOptions.${o.option}.title`)}</span><span className="text-sm font-semibold text-navy-800" data-testid={`repack-price-${o.option}`}>{price(o)}</span></span>}
              checked={on[o.option]}
              onChange={(e) => toggle(o.option, e.target.checked)}
            />
            <div className="ml-7 mt-1 space-y-0.5 text-sm text-charcoal-700">
              <p>{t(`shipments.repackOptions.${o.option}.text`)}</p>
              <p data-testid={`repack-weight-${o.option}`}>{weightEffectText(o.weightDeltaGrams, { perItem: o.perItem, weightKnown })}</p>
              <p data-testid={`repack-shipping-${o.option}`}>{weightKnown ? shippingEffectText(o.shippingDeltaInr) : ''}</p>
            </div>
            {o.option === 'FRAGILE_PROTECTION' && on.FRAGILE_PROTECTION && (
              <fieldset className="ml-7 mt-3 space-y-2" data-testid="fragile-items">
                <legend className="text-xs font-semibold uppercase tracking-wider text-charcoal-600">{t('shipments.repackOptions.FRAGILE_PROTECTION.pick')}</legend>
                {items.map((i) => (
                  <Checkbox
                    key={i.id}
                    label={i.productName}
                    checked={selection.fragileItemIds.includes(i.id)}
                    onChange={(e) => onChange({ ...selection, fragileItemIds: e.target.checked ? [...selection.fragileItemIds, i.id] : selection.fragileItemIds.filter((x) => x !== i.id) })}
                  />
                ))}
                <p className="text-xs font-semibold text-charcoal-800" data-testid="fragile-total">{t('shipments.repackOptions.fragileTotal', { count: selection.fragileItemIds.length, price: inrShort(o.feeInr) })} = {inrShort(o.feeInr * selection.fragileItemIds.length)}</p>
              </fieldset>
            )}
          </li>
        ))}
      </ul>
      <p className="text-xs text-charcoal-600">{t('shipments.repackOptions.note')}</p>
    </fieldset>
  );
}
