'use client';

import { ID_DOCUMENT_HAS_BACK, ID_DOCUMENT_LABELS, ID_DOCUMENT_TYPES, INDIA_ONLY_ID_DOCUMENTS, idNumberHint, idNumberProblem, type IdDocumentType, type IdVerificationStatus } from '@rootslocker/shared';
import { useState } from 'react';
import { Alert, Badge, Button, Card, Checkbox, Input, Loading, Select } from '@/components/ui';
import { CountrySelect } from '@/components/ui/CountrySelect';
import { t } from '@/i18n';
import { api, ApiError, uploadToPresignedUrl, useApi } from '@/lib/api';

interface MyVerification {
  id: string;
  status: IdVerificationStatus;
  documentType: IdDocumentType;
  documentNumberMasked: string;
  rejectionReason?: string;
}

const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';

/** Profile verification with a government ID: upload, then follow the review. Optional. */
export function IdentityVerificationCard({ onChanged }: { onChanged: () => void }) {
  const mine = useApi<{ verification: MyVerification | null }>('/me/identity');
  const [showForm, setShowForm] = useState(false);
  const v = mine.data?.verification;
  const vars = v ? { document: ID_DOCUMENT_LABELS[v.documentType], number: v.documentNumberMasked, reason: v.rejectionReason } : undefined;

  async function withdraw() {
    if (!window.confirm(t('identity.withdrawConfirm'))) return;
    await api('/me/identity/withdraw', { method: 'POST', body: {} });
    await mine.reload();
    onChanged();
  }

  const canSubmit = !v || v.status === 'REJECTED' || v.status === 'WITHDRAWN';
  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-bold">{t('identity.title')}</h2>
        {v?.status === 'VERIFIED' && <Badge tone="green">{t('identity.badge')}</Badge>}
        {v?.status === 'PENDING' && <Badge tone="accent">{t('identity.pendingBadge')}</Badge>}
      </div>
      {mine.loading ? <Loading /> : (
        <div className="space-y-4" data-testid="identity-verification">
          {v?.status === 'VERIFIED' && <Alert tone="success">{t('identity.verified', vars)}</Alert>}
          {v?.status === 'PENDING' && (
            <Alert tone="info">
              {t('identity.pending', vars)}{' '}
              <button className="font-semibold underline" onClick={withdraw}>{t('identity.withdraw')}</button>
            </Alert>
          )}
          {v?.status === 'REJECTED' && <Alert tone="warning">{t('identity.rejected', vars)}</Alert>}
          {canSubmit && (
            <>
              <p className="text-sm text-charcoal-600">{t('identity.intro')}</p>
              {showForm ? (
                <SubmitForm onDone={async () => { setShowForm(false); await mine.reload(); onChanged(); }} onCancel={() => setShowForm(false)} />
              ) : (
                <Button variant="secondary" onClick={() => setShowForm(true)}>{v ? t('identity.uploadAgain') : t('identity.submit')}</Button>
              )}
            </>
          )}
        </div>
      )}
    </Card>
  );
}

function SubmitForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [type, setType] = useState<IdDocumentType>('PAN');
  const [number, setNumber] = useState('');
  const [front, setFront] = useState<File>();
  const [back, setBack] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const indiaOnly = INDIA_ONLY_ID_DOCUMENTS.includes(type);
  const numberProblem = number ? idNumberProblem(type, number) : undefined;

  async function upload(file: File) {
    const up = await api<{ key: string; url: string; method: 'PUT'; headers: Record<string, string> }>('/me/identity/uploads', { method: 'POST', body: { contentType: file.type, contentLength: file.size } });
    await uploadToPresignedUrl(up, file);
    return up.key;
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (!front) return;
    setBusy(true);
    setError(undefined);
    try {
      const files = [{ key: await upload(front), side: 'FRONT' }];
      if (back && ID_DOCUMENT_HAS_BACK[type]) files.push({ key: await upload(back), side: 'BACK' });
      await api('/me/identity', {
        method: 'POST',
        body: { documentType: type, issuingCountry: indiaOnly ? 'IN' : f.get('issuingCountry'), nameOnDocument: f.get('nameOnDocument'), documentNumber: number, files, consent: f.get('consent') === 'on' },
      });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? (err.details?.map((d) => d.message).join(' ') || err.message) : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl bg-mist-100 p-4" data-testid="identity-form">
      <p className="text-xs text-charcoal-600">{t('identity.privacy')}</p>
      {type === 'AADHAAR' && <Alert tone="warning">{t('identity.aadhaarNote')}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label={t('identity.documentType')} value={type} onChange={(e) => { setType(e.target.value as IdDocumentType); setNumber(''); setBack(undefined); }}>
          {ID_DOCUMENT_TYPES.map((d) => <option key={d} value={d}>{ID_DOCUMENT_LABELS[d]}</option>)}
        </Select>
        {indiaOnly ? <Input label={t('identity.issuingCountry')} value="India" readOnly disabled /> : <CountrySelect residence name="issuingCountry" label={t('identity.issuingCountry')} defaultValue="IN" />}
        <Input name="nameOnDocument" label={t('identity.nameOnDocument')} maxLength={120} required />
        <Input
          label={type === 'AADHAAR' ? t('identity.aadhaarLast4') : t('identity.documentNumber')}
          value={number}
          onChange={(e) => setNumber(e.target.value)}
          maxLength={type === 'AADHAAR' ? 4 : 40}
          inputMode={type === 'AADHAAR' ? 'numeric' : undefined}
          autoComplete="off"
          hint={idNumberHint(type)}
          error={numberProblem}
          required
        />
      </div>
      <label className="block text-sm font-semibold">{t('identity.front')}
        <input type="file" accept={ACCEPT} required className="mt-1 block text-sm font-normal" onChange={(e) => setFront(e.currentTarget.files?.[0])} />
      </label>
      {ID_DOCUMENT_HAS_BACK[type] && (
        <label className="block text-sm font-semibold">{t('identity.backOptional')}
          <input key={type} type="file" accept={ACCEPT} className="mt-1 block text-sm font-normal" onChange={(e) => setBack(e.currentTarget.files?.[0])} />
        </label>
      )}
      <p className="text-xs text-charcoal-600">{t('identity.fileHint')}</p>
      <Checkbox name="consent" label={t('identity.consent')} required />
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex gap-3">
        <Button type="submit" disabled={busy || !!numberProblem || !front}>{busy ? t('identity.submitting') : t('identity.submit')}</Button>
        <Button type="button" variant="secondary" onClick={onCancel}>{t('common.cancel')}</Button>
      </div>
    </form>
  );
}
