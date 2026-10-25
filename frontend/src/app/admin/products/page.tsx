'use client';

import { PRODUCT_STATUSES, type Product } from '@rootslocker/shared';
import { RequirePermission } from '@/components/admin/AdminShell';
import { AdminLink, StatusFilteredList } from '@/components/admin/common';
import { LinkButton, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { inr } from '@/lib/format';

export default function AdminProducts() {
  return (
    <RequirePermission permission="catalog:write">
      <PageHeader title={t('admin.nav.products')} actions={<LinkButton href="/admin/products/edit/" variant="accent">New product</LinkButton>} />
      <StatusFilteredList<Product>
        basePath="/admin/products"
        statuses={PRODUCT_STATUSES}
        statusEntity="product"
        head={['Product', 'Slug', 'Price', 'Stock', t('common.status'), 'Eligibility']}
        row={(p) => (
          <>
            <Td><AdminLink href={`/admin/products/edit/?id=${p.id}`}>{p.name}</AdminLink></Td>
            <Td className="font-mono text-xs">{p.slug}</Td>
            <Td>{inr(p.priceInr)}</Td>
            <Td>{p.stock}</Td>
            <Td><StatusBadge entity="product" status={p.status} /></Td>
            <Td><StatusBadge entity="eligibility" status={p.shippingEligibility} /></Td>
          </>
        )}
      />
    </RequirePermission>
  );
}
