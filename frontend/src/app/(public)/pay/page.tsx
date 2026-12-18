import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PayQuote } from '@/components/marketing/PayQuote';
import { SimplePage } from '@/components/marketing/Sections';
import { Loading } from '@/components/ui';

// A customer's own quote, reached from a private link: never indexed or shared in previews.
export const metadata: Metadata = { title: 'Pay your quote', robots: { index: false, follow: false } };

export default function PayPage() {
  return (
    <SimplePage title="Pay your quote" intro="Check your quote and pay online by card, UPI or net banking. Your GST invoice is ready as soon as you have paid.">
      <Suspense fallback={<Loading />}>
        <PayQuote />
      </Suspense>
    </SimplePage>
  );
}
