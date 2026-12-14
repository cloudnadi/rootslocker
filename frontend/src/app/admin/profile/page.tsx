'use client';

import type { AdminRole } from '@rootslocker/shared';
import { useState } from 'react';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Badge, Button, Card, ErrorState, Input, Loading, PageHeader } from '@/components/ui';
import { t } from '@/i18n';

interface MyProfile { id: string; email: string; name: string; roles: AdminRole[] }

/** Every staff member can change their own name here. Email (the sign-in) and roles are managed under Staff. */
export default function MyProfilePage() {
  const { data, error, loading, reload } = useAdminApi<MyProfile>('/admin/me/profile');
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  const [busy, setBusy] = useState(false);
  if (loading) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      await adminApi('/admin/me/profile', { method: 'PATCH', body: { name: f.get('name') } });
      setMsg({ tone: 'success', text: t('admin.staff.profileSaved') });
      void reload();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title={t('admin.staff.myProfile')} intro={t('admin.staff.myProfileIntro')} />
      {msg && <div className="mb-4" role="status"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <Card>
        <form onSubmit={save} className="grid max-w-xl gap-4" onChange={() => setMsg(undefined)}>
          <Input name="name" label={t('admin.staff.name')} defaultValue={data.name} required maxLength={120} autoComplete="name" />
          <Input label={t('admin.staff.email')} value={data.email} readOnly disabled />
          <div>
            <p className="mb-1 text-sm font-semibold">{t('admin.staff.roles')}</p>
            <div className="flex flex-wrap gap-1">{data.roles.map((r) => <Badge key={r} tone={r === 'SUPER_ADMIN' ? 'accent' : 'neutral'}>{t(`admin.staff.roleNames.${r}`)}</Badge>)}</div>
          </div>
          <div><Button type="submit" loading={busy}>{t('common.save')}</Button></div>
        </form>
      </Card>
    </>
  );
}
