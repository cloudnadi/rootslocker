import { countryLabel } from '@rootslocker/shared';
import { LogoFull } from '@/components/brand/Logo';

interface LabelAddress {
  name: string;
  line1: string;
  line2?: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  phone: string;
}

/** What GET /admin/shipments/{id}/label returns. */
export interface ShippingLabelData {
  shipmentNumber: string;
  lockerId: string;
  from: LabelAddress;
  fromConfigured: boolean;
  to: LabelAddress;
  weightGrams: number;
  carrierName?: string;
  serviceLevelName?: string;
  trackingNumber?: string;
  printedAt: string;
}

/** 17500 g → "17.5 KG" */
const kg = (grams: number) => `${Number((grams / 1000).toFixed(2))} KG`;

/** The label is dated the day it is printed, at the hub (India time), as dd/mm/yyyy. */
const labelDate = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso));

/** The country as written on the label: the name for a code (JP → JAPAN), else as stored (India → INDIA). */
const countryName = (c: string) => (c.length === 2 ? countryLabel(c) : c).toUpperCase();

/** "Tokyo 134-0085" — the region is left out when it repeats the city. */
const cityLine = (a: LabelAddress) => [a.city, a.region !== a.city ? a.region : undefined].filter(Boolean).join(', ') + ` ${a.postalCode}`;

/**
 * The A4 shipping label (210 × 297 mm) in the brand colours: navy #1A245A, orange #EE7300. The recipient is the
 * largest block so couriers read it first. Printed through `window.print()`; see `.rl-print-root` in globals.css.
 */
export function ShippingLabel({ label }: { label: ShippingLabelData }) {
  const { from, to } = label;
  return (
    <div className="box-border bg-white p-[10mm] font-sans text-charcoal-950" style={{ width: '210mm', height: '297mm', printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' }}>
      <div className="flex h-full flex-col overflow-hidden rounded-md border-2 border-navy-800">
        <div className="flex items-center justify-between bg-navy-800 px-7 py-4 text-white">
          <span className="text-2xl font-extrabold tracking-[0.08em]">SHIPPING LABEL</span>
          <span className="text-sm font-semibold tracking-[0.12em]">INTERNATIONAL · {countryName(from.country)} → {countryName(to.country)}</span>
        </div>

        <div className="flex flex-grow flex-col justify-center border-b-2 border-navy-800 px-10 py-8">
          <div className="mb-5 flex items-center gap-3">
            <span className="rounded bg-accent-400 px-3.5 py-1.5 text-xl font-extrabold tracking-[0.14em] text-charcoal-950">TO</span>
            <span className="h-0.5 flex-grow bg-navy-800" />
          </div>
          <p className="mb-3.5 text-[42px] font-extrabold leading-tight text-navy-800">{to.name.toUpperCase()}</p>
          <div className="text-[26px] font-medium leading-snug">
            <p>{to.line1}</p>
            {to.line2 && <p>{to.line2}</p>}
            <p>{cityLine(to)}</p>
            <p className="mt-1.5 font-bold tracking-[0.06em]">{countryName(to.country)}</p>
            <p className="mt-3 text-xl">Tel: {to.phone}</p>
          </div>
        </div>

        <div className="flex border-b-2 border-navy-800">
          <div className="flex-[1.6] border-r-2 border-navy-800 px-7 py-6">
            <p className="mb-2.5 text-[15px] font-extrabold tracking-[0.14em] text-navy-800">FROM</p>
            <div className="text-base leading-normal">
              <p className="font-bold">{from.name.toUpperCase()}</p>
              <p>{from.line1}</p>
              {from.line2 && <p>{from.line2}</p>}
              <p>{cityLine(from)}</p>
              <p className="font-semibold">{countryName(from.country)}</p>
              <p>Tel: {from.phone}</p>
            </div>
          </div>
          <div className="flex flex-1 flex-col">
            <div className="flex flex-1 flex-col justify-center gap-1 border-b border-navy-800 px-5 py-3.5">
              <span className="text-xs font-semibold tracking-[0.1em] text-charcoal-600">WEIGHT</span>
              <span className="text-[26px] font-extrabold text-navy-800">{kg(label.weightGrams)}</span>
            </div>
            <div className="flex flex-1 flex-col justify-center gap-1 px-5 py-3.5">
              <span className="text-xs font-semibold tracking-[0.1em] text-charcoal-600">DATE</span>
              <span className="text-[26px] font-extrabold text-navy-800">{labelDate(label.printedAt)}</span>
            </div>
          </div>
        </div>

        <dl className="grid grid-cols-3 gap-4 border-b-2 border-navy-800 px-7 py-3 text-sm">
          <div><dt className="text-xs font-semibold tracking-[0.1em] text-charcoal-600">SHIPMENT</dt><dd className="font-bold">{label.shipmentNumber}</dd></div>
          <div><dt className="text-xs font-semibold tracking-[0.1em] text-charcoal-600">CARRIER</dt><dd className="font-bold">{[label.carrierName, label.serviceLevelName].filter(Boolean).join(' · ') || '—'}</dd></div>
          <div><dt className="text-xs font-semibold tracking-[0.1em] text-charcoal-600">TRACKING</dt><dd className="font-bold">{label.trackingNumber ?? '—'}</dd></div>
        </dl>

        <div className="flex items-center gap-6 bg-mist-100 px-7 py-6">
          <LogoFull className="h-[88px] w-auto shrink-0" />
          <span className="w-0.5 self-stretch bg-accent-400" aria-hidden="true" />
          <div className="space-y-1.5">
            <p className="text-[17px] font-bold leading-snug text-navy-800">Your personal shopper &amp; shipping partner in India</p>
            <p className="text-sm leading-snug text-charcoal-700">Shop from India, and we’ll ship it to you, wherever you are.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
