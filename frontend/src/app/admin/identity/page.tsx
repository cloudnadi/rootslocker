'use client';

import { ID_DOCUMENT_EXPIRES, ID_DOCUMENT_LABELS, ID_REJECTION_REASONS, ID_VERIFICATION_STATUSES, ID_VERIFICATION_STATUS_LABELS, countryLabel, type IdentityVerification, type IdVerificationStatus } from '@rootslocker/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { RequirePermission } from '@/components/admin/AdminShell';
import { AdminLink, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Badge, Button, Card, DataTable, DefinitionList, EmptyState, ErrorState, Input, Loading, PageHeader, Select, Td, Textarea } from '@/components/ui';
import { RawImage } from '@/components/ui/RawImage';
import { t } from '@/i18n';
import { date } from '@/lib/format';

type ListedFile = { id: string; side: 'FRONT' | 'BACK'; contentType: string };
type Row = Omit<IdentityVerification, 'files'> & { files: ListedFile[] };
type Detail = Omit<Row, 'files'> & {
  files: (ListedFile & { url: string })[];
  linkExpiresInSeconds: number;
  profile?: { fullName: string; email: string; country: string; phone?: string; lockerId?: string; status: string };
};

const TONE: Record<IdVerificationStatus, 'neutral' | 'accent' | 'green' | 'red'> = { PENDING: 'accent', VERIFIED: 'green', REJECTED: 'red', WITHDRAWN: 'neutral', EXPIRED: 'neutral' };

function Review({ id, onDecided }: { id: string; onDecided: () => void }) {
  const { data, error, loading, reload } = useAdminApi<Detail>(`/admin/identity-verifications/${id}`);
  const [reason, setReason] = useState('');
  const [expiresOn, setExpiresOn] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  if (loading) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;
  const nameDiffers = data.profile && data.profile.fullName.trim().toLowerCase() !== data.nameOnDocument.trim().toLowerCase();

  async function decide(action: 'approve' | 'reject') {
    if (action === 'approve' && !window.confirm(`Mark ${data!.customerName}'s profile as verified?`)) return;
    setBusy(true);
    setMsg(undefined);
    try {
      await adminApi(`/admin/identity-verifications/${id}/${action}`, { body: action === 'reject' ? { reason } : expiresOn ? { expiresOn } : {} });
      onDecided();
    } catch (err) {
      setMsg(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="font-bold">{data.verificationNumber}</h2>
        <Badge tone={TONE[data.status]}>{ID_VERIFICATION_STATUS_LABELS[data.status]}</Badge>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <DefinitionList rows={[
            ['Customer', <AdminLink key="c" href={`/admin/customers/view/?id=${data.userId}`}>{data.profile?.fullName ?? data.customerName}</AdminLink>],
            ['Email', data.profile?.email ?? data.customerEmail],
            ['Profile country', data.profile ? countryLabel(data.profile.country) : '—'],
            ['Document', ID_DOCUMENT_LABELS[data.documentType]],
            ['Issued by', countryLabel(data.issuingCountry)],
            ['Name on document', data.nameOnDocument],
            ['Number (last 4)', data.documentNumberMasked],
            ...(data.expiresOn ? [['Expires', date(data.expiresOn)] as [string, string]] : []),
            ['Submitted', date(data.createdAt, true)],
            ...(data.decidedAt ? [['Decided', `${date(data.decidedAt, true)}${data.decidedByEmail ? ` by ${data.decidedByEmail}` : ''}`] as [string, string]] : []),
            ...(data.rejectionReason ? [['Reason given', data.rejectionReason] as [string, string]] : []),
          ]} />
          {nameDiffers && <Alert tone="warning">The name on the document is not exactly the name on the profile ({data.profile!.fullName}). Check it is the same person before approving.</Alert>}
          <Alert tone="info">
            Check that: the photo is clear and every corner is visible; the name matches the profile; the last 4 characters match; the document has not expired and the expiry date matches; an Aadhaar is masked (first 8 digits hidden). The files are deleted as soon as you approve or reject. Do not save, screenshot or forward the document. Opening it is recorded in the audit log.
          </Alert>
        </div>
        <div className="space-y-3">
          {data.filesDeletedAt ? <p className="text-sm text-charcoal-600">The files were deleted on {date(data.filesDeletedAt, true)}.</p> : data.files.map((f) => (
            <figure key={f.id}>
              <figcaption className="mb-1 text-xs font-semibold">{f.side === 'FRONT' ? 'Front' : 'Back'}</figcaption>
              {f.contentType.startsWith('image/')
                ? <RawImage src={f.url} alt={`${ID_DOCUMENT_LABELS[data.documentType]}, ${f.side.toLowerCase()}`} className="max-h-96 w-full rounded-lg border border-charcoal-900/10 object-contain" referrerPolicy="no-referrer" />
                : <a className="text-sm font-semibold underline" href={f.url} rel="noopener noreferrer">Download PDF</a>}
            </figure>
          ))}
          {!data.filesDeletedAt && <p className="text-xs text-charcoal-600">Links expire after {Math.round(data.linkExpiresInSeconds / 60)} minutes. <button className="underline" onClick={reload}>Reload</button></p>}
        </div>
      </div>
      {data.status === 'PENDING' && (
        <div className="mt-6 space-y-3 border-t border-charcoal-900/10 pt-4">
          {msg && <Alert tone="error">{msg}</Alert>}
          {ID_DOCUMENT_EXPIRES[data.documentType] && (
            <div className="max-w-xs"><Input type="date" label="Expiry date (correct it if it differs from the document)" value={expiresOn ?? data.expiresOn ?? ''} onChange={(e) => setExpiresOn(e.target.value)} /></div>
          )}
          <Select label="Reason (if rejecting)" value={ID_REJECTION_REASONS.includes(reason as never) ? reason : ''} onChange={(e) => setReason(e.target.value)}>
            <option value="">Choose a reason, or write one below</option>
            {ID_REJECTION_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </Select>
          <Textarea label="Message to the customer" value={reason} maxLength={300} rows={2} onChange={(e) => setReason(e.target.value)} />
          <div className="flex gap-3">
            <Button onClick={() => decide('approve')} disabled={busy}>Approve: profile verified</Button>
            <Button variant="danger" onClick={() => decide('reject')} disabled={busy || !reason.trim()}>Reject and delete files</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function Queue() {
  const router = useRouter();
  const selected = useSearchParams().get('id');
  const [status, setStatus] = useState<string>('PENDING');
  const { data, error, loading, reload } = useAdminApi<{ items: Row[]; pendingCount?: number }>(`/admin/identity-verifications?${new URLSearchParams(status ? { status } : {})}`);
  const open = (id?: string) => router.push(id ? `/admin/identity/?id=${id}` : '/admin/identity/');

  return (
    <>
      <PageHeader title={t('admin.nav.identity')} intro="Customers who uploaded a government ID to verify their profile. Open one to view the document, then approve or reject it. The document is deleted once you decide; only the masked record is kept. Passports and licences expire on their date and the customer is asked for a new one." />
      <div className="space-y-6">
        {selected && (
          <div className="space-y-2">
            <button className="text-sm font-semibold underline" onClick={() => open()}>← Back to the list</button>
            <Review key={selected} id={selected} onDecided={() => { open(); reload(); }} />
          </div>
        )}
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-60">
            <Select label={t('common.status')} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">{t('common.all')}</option>
              {ID_VERIFICATION_STATUSES.map((s) => <option key={s} value={s}>{ID_VERIFICATION_STATUS_LABELS[s]}</option>)}
            </Select>
          </div>
          {data?.pendingCount !== undefined && <p className="pb-2 text-sm text-charcoal-600">{data.pendingCount} awaiting review</p>}
        </div>
        {loading ? <Loading /> : error || !data ? <ErrorState error={error} onRetry={reload} /> : !data.items.length ? <EmptyState title={t('common.none')} /> : (
          <DataTable head={['Reference', 'Customer', 'Document', 'Submitted', t('common.status'), '']}>
            {data.items.map((v) => (
              <tr key={v.id}>
                <Td>{v.verificationNumber}</Td>
                <Td>{v.customerName}<p className="text-xs text-charcoal-600">{v.customerEmail}</p></Td>
                <Td>{ID_DOCUMENT_LABELS[v.documentType]}<p className="text-xs text-charcoal-600">{v.documentNumberMasked}</p></Td>
                <Td>{date(v.createdAt, true)}</Td>
                <Td><Badge tone={TONE[v.status]}>{ID_VERIFICATION_STATUS_LABELS[v.status]}</Badge></Td>
                <Td><button className="text-sm font-semibold underline" onClick={() => open(v.id)}>{v.status === 'PENDING' ? 'Review' : 'View'}</button></Td>
              </tr>
            ))}
          </DataTable>
        )}
      </div>
    </>
  );
}

export default function Page() {
  return <RequirePermission permission="identity:review"><Suspense fallback={<Loading />}><Queue /></Suspense></RequirePermission>;
}
