'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { CONTACT_TOPICS, isContactTopic } from '@rootslocker/shared';
import { Alert, Button, Card, Checkbox, Input, Select, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { usePrefillContact } from '@/lib/auth/usePrefillContact';
import { useCaptcha } from '@/lib/captcha';

export function ContactForm() {
  // /contact/?topic=sourcing preselects the topic.
  const requested = useSearchParams().get('topic');
  const defaultTopic = isContactTopic(requested) ? requested : 'general';
  const [sent, setSent] = useState<string>();
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  usePrefillContact(formRef);
  const captcha = useCaptcha('contact');

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<{ ticketNumber: string; acknowledgementSent?: boolean }>('/public/contact', {
        realm: 'public',
        body: { name: f.get('name'), email: f.get('email'), topic: f.get('topic'), subject: f.get('subject'), message: f.get('message'), website: f.get('website') || undefined, captchaToken: captcha.token() },
      });
      setSent(res.ticketNumber);
      setAcknowledged(!!res.acknowledgementSent);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.errorGeneric'));
    } finally {
      captcha.reset();
      setBusy(false);
    }
  }

  if (sent) return <Alert tone="success">{t('contact.sent', { ref: sent })}{acknowledged && <> {t('contact.acknowledged')}</>}</Alert>;
  return (
    <Card>
      <form ref={formRef} onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate={false}>
        <Input name="name" label={t('contact.name')} required maxLength={120} autoComplete="name" />
        <Input name="email" type="email" label={t('contact.email')} required maxLength={200} autoComplete="email" />
        <div className="sm:col-span-2">
          <Select name="topic" label={t('contact.topic')} defaultValue={defaultTopic}>
            {CONTACT_TOPICS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </Select>
        </div>
        <div className="sm:col-span-2"><Input name="subject" label={t('contact.subject')} required maxLength={160} /></div>
        <div className="sm:col-span-2"><Textarea name="message" label={t('contact.message')} required maxLength={5000} rows={6} /></div>
        {/* Honeypot for bots — hidden from people and assistive technology. */}
        <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
        <div className="sm:col-span-2">
          <Checkbox
            name="consent"
            required
            label={<>{t('contact.consentStart')} <Link className="underline" href="/legal/privacy/">{t('legal.links.privacy')}</Link> {t('contact.consentEnd')}</>}
          />
        </div>
        {captcha.element}
        {error && <div className="sm:col-span-2"><Alert tone="error">{error}</Alert></div>}
        <div className="sm:col-span-2"><Button type="submit" loading={busy}>{t('contact.send')}</Button></div>
      </form>
    </Card>
  );
}
