'use client';

import { TICKET_CATEGORIES } from '@rootslocker/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button, Card, Input, PageHeader, Select, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError } from '@/lib/api';

export default function NewTicketPage() {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <PageHeader title={t('support.newTitle')} />
      <Card>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            setBusy(true);
            try {
              const tk = await api<{ id: string }>('/me/support/tickets', { body: { category: f.get('category'), subject: f.get('subject'), message: f.get('message') } });
              router.push(`/account/support/view/?id=${tk.id}`);
            } catch (err) {
              setError(err instanceof ApiError ? err.message : t('common.errorGeneric'));
              setBusy(false);
            }
          }}
        >
          <Select name="category" label={t('support.category')}>
            {TICKET_CATEGORIES.map((c) => <option key={c} value={c}>{t(`support.categories.${c}`)}</option>)}
          </Select>
          <Input name="subject" label={t('support.subject')} required maxLength={160} />
          <Textarea name="message" label={t('support.message')} required maxLength={5000} rows={6} />
          {error && <Alert tone="error">{error}</Alert>}
          <Button type="submit" loading={busy}>{t('support.send')}</Button>
        </form>
      </Card>
    </>
  );
}
