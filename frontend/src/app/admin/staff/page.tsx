'use client';

import { ADMIN_ROLES, type AdminRole } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Badge, Button, Card, Checkbox, DataTable, ErrorState, Input, Loading, PageHeader, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date } from '@/lib/format';

interface StaffMember {
  id: string;
  email: string;
  name: string;
  roles: AdminRole[];
  status: 'INVITED' | 'ACTIVE' | 'RESET_REQUIRED';
  enabled: boolean;
  createdAt: string;
}

type Message = { tone: 'success' | 'error'; text: string };

function RoleCheckboxes({ selected, onChange }: { selected: AdminRole[]; onChange: (roles: AdminRole[]) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-semibold">{t('admin.staff.roles')}</legend>
      {ADMIN_ROLES.map((role) => (
        <Checkbox
          key={role}
          checked={selected.includes(role)}
          onChange={(e) => onChange(e.target.checked ? [...selected, role] : selected.filter((r) => r !== role))}
          label={
            <span>
              <span className="font-semibold">{t(`admin.staff.roleNames.${role}`)}</span>
              <span className="block text-xs text-charcoal-600">{t(`admin.staff.roleHelp.${role}`)}</span>
            </span>
          }
        />
      ))}
    </fieldset>
  );
}

function InviteForm({ onDone }: { onDone: (msg: Message) => void }) {
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [busy, setBusy] = useState(false);
  return (
    <Card>
      <h2 className="font-bold">{t('admin.staff.invite')}</h2>
      <p className="mb-4 mt-1 text-sm text-charcoal-600">{t('admin.staff.inviteHint')}</p>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const f = new FormData(form);
          setBusy(true);
          try {
            const m = await adminApi<StaffMember>('/admin/staff', { method: 'POST', body: { email: f.get('email'), name: f.get('name'), roles } });
            form.reset();
            setRoles([]);
            onDone({ tone: 'success', text: t('admin.staff.invited', { email: m.email }) });
          } catch (err) {
            onDone({ tone: 'error', text: errorText(err) });
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Input name="name" label={t('admin.staff.name')} required maxLength={120} autoComplete="off" />
          <Input name="email" type="email" label={t('admin.staff.email')} required maxLength={200} autoComplete="off" />
        </div>
        <RoleCheckboxes selected={roles} onChange={setRoles} />
        <Button type="submit" loading={busy} disabled={!roles.length}>{t('admin.staff.sendInvite')}</Button>
      </form>
    </Card>
  );
}

function StatusCell({ m }: { m: StaffMember }) {
  if (!m.enabled) return <Badge tone="red">{t('admin.staff.statusValue.DISABLED')}</Badge>;
  const tone = m.status === 'ACTIVE' ? 'green' : 'accent';
  return <Badge tone={tone}>{t(`admin.staff.statusValue.${m.status}`)}</Badge>;
}

function StaffRow({ m, isSelf, onDone }: { m: StaffMember; isSelf: boolean; onDone: (msg: Message) => void }) {
  const [editing, setEditing] = useState(false);
  const [roles, setRoles] = useState<AdminRole[]>(m.roles);
  const [name, setName] = useState(m.name);
  const [busy, setBusy] = useState(false);

  async function act(path: string, body: unknown, success: string, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    try {
      await adminApi(`/admin/staff/${m.id}/${path}`, { method: path === 'roles' ? 'PUT' : 'POST', body });
      setEditing(false);
      onDone({ tone: 'success', text: success });
    } catch (err) {
      onDone({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  /** Saves the name (if changed) and the roles (if changed) from the edit panel. */
  async function saveEdit() {
    setBusy(true);
    try {
      if (name.trim() !== m.name) await adminApi(`/admin/staff/${m.id}`, { method: 'PATCH', body: { name } });
      if ([...roles].sort().join() !== [...m.roles].sort().join()) await adminApi(`/admin/staff/${m.id}/roles`, { method: 'PUT', body: { roles } });
      setEditing(false);
      onDone({ tone: 'success', text: t('admin.staff.rolesSaved', { email: m.email }) });
    } catch (err) {
      onDone({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <tr>
        <Td>
          <span className="font-semibold">{m.name || m.email}</span>
          {isSelf && <span className="ml-2"><Badge>{t('admin.staff.you')}</Badge></span>}
          <span className="block text-xs text-charcoal-600">{m.email}</span>
        </Td>
        <Td>
          <div className="flex flex-wrap gap-1">
            {m.roles.length ? m.roles.map((r) => <Badge key={r} tone={r === 'SUPER_ADMIN' ? 'accent' : 'neutral'}>{t(`admin.staff.roleNames.${r}`)}</Badge>) : <span className="text-xs text-red-700">{t('admin.staff.noRoles')}</span>}
          </div>
        </Td>
        <Td><StatusCell m={m} /></Td>
        <Td>{date(m.createdAt)}</Td>
        <Td>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => { setRoles(m.roles); setName(m.name); setEditing((v) => !v); }} aria-expanded={editing}>
              {t('admin.staff.editRoles')}
            </Button>
            {!isSelf && m.enabled && (
              <Button variant="secondary" disabled={busy} onClick={() => act('temporary-password', {}, t('admin.staff.passwordSent', { email: m.email }), t('admin.staff.confirmPassword', { email: m.email }))}>
                {t('admin.staff.sendPassword')}
              </Button>
            )}
            {!isSelf && (m.enabled ? (
              <Button variant="danger" disabled={busy} onClick={() => act('disable', {}, t('admin.staff.disabled', { email: m.email }), t('admin.staff.confirmDisable', { email: m.email }))}>
                {t('admin.staff.disable')}
              </Button>
            ) : (
              <Button variant="secondary" disabled={busy} onClick={() => act('enable', {}, t('admin.staff.enabled', { email: m.email }))}>
                {t('admin.staff.enable')}
              </Button>
            ))}
          </div>
        </Td>
      </tr>
      {editing && (
        <tr>
          <td colSpan={5} className="bg-mist-100 px-4 py-4">
            <div className="mb-4 max-w-sm"><Input label={t('admin.staff.name')} value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} autoComplete="off" /></div>
            <RoleCheckboxes selected={roles} onChange={setRoles} />
            <div className="mt-4 flex gap-2">
              <Button disabled={busy || !roles.length || !name.trim()} onClick={() => void saveEdit()}>{t('admin.staff.saveRoles')}</Button>
              <Button variant="secondary" onClick={() => setEditing(false)}>{t('admin.staff.cancel')}</Button>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export default function StaffPage() {
  const { userId } = useAdmin();
  const { data, error, loading, reload } = useAdminApi<{ items: StaffMember[] }>('/admin/staff');
  const [msg, setMsg] = useState<Message>();
  const done = (m: Message) => {
    setMsg(m);
    if (m.tone === 'success') void reload();
  };

  return (
    <RequirePermission permission="staff:manage">
      <PageHeader title={t('admin.nav.staff')} intro={t('admin.staff.intro')} />
      {msg && <div className="mb-4" role="status"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <div className="space-y-6">
        <InviteForm onDone={done} />
        {loading ? <Loading /> : error || !data ? <ErrorState error={error} onRetry={reload} /> : (
          <DataTable head={[t('admin.staff.member'), t('admin.staff.roles'), t('admin.staff.status'), 'Added', t('admin.staff.actions')]}>
            {data.items.map((m) => <StaffRow key={m.id} m={m} isSelf={m.id === userId} onDone={done} />)}
          </DataTable>
        )}
      </div>
    </RequirePermission>
  );
}
