'use client';

import { TICKET_CATEGORIES } from '@rootslocker/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useState } from 'react';
import { Alert, Button, Card, Input, PageHeader, Select, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError } from '@/lib/api';

function NewTicketForm() {
  const router = useRouter();
  const params = useSearchParams();
  // Arriving from a locker item ("Contact support about parcel …"): the ticket is about that item.
  const itemId = params.get('item') ?? undefined;
  const ref = params.get('ref') ?? '';
  const name = params.get('name') ?? '';
  // "Reply to our team" on an item the team asked a question about, else "Contact support" about missing photos.
  const reply = Boolean(itemId) && params.get('about') === 'reply';
  const subject = reply ? t('support.replySubject', { ref }) : itemId ? `Photos missing for parcel ${ref}` : undefined;
  const message = reply ? `${t('support.replyMessage', { name, ref })}\n\n` : itemId ? `There are no photos for my parcel "${name}" (reference ${ref}). Could you add them or tell me what happened?` : undefined;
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
              const tk = await api<{ id: string }>('/me/support/tickets', { body: { category: f.get('category'), subject: f.get('subject'), message: f.get('message'), ...(itemId ? { relatedEntity: { type: 'LOCKER_ITEM', id: itemId } } : {}) } });
              router.push(`/account/support/view/?id=${tk.id}`);
            } catch (err) {
              setError(err instanceof ApiError ? err.message : t('common.errorGeneric'));
              setBusy(false);
            }
          }}
        >
          <Select name="category" label={t('support.category')} defaultValue={itemId ? 'PACKAGE_ISSUE' : undefined}>
            {TICKET_CATEGORIES.map((c) => <option key={c} value={c}>{t(`support.categories.${c}`)}</option>)}
          </Select>
          <Input name="subject" label={t('support.subject')} required maxLength={160} defaultValue={subject} />
          <Textarea name="message" label={t('support.message')} required maxLength={5000} rows={6} defaultValue={message} autoFocus={reply} />
          {error && <Alert tone="error">{error}</Alert>}
          <Button type="submit" loading={busy}>{t('support.send')}</Button>
        </form>
      </Card>
    </>
  );
}

export default function NewTicketPage() {
  return (
    <Suspense>
      <NewTicketForm />
    </Suspense>
  );
}
