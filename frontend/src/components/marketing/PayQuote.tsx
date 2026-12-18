'use client';

import { SUPPORT_CONTACT, type ProviderCheckout, type WalkInQuoteDisplayStatus } from '@rootslocker/shared';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, Button, Card, DataTable, Input, Loading, Td } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { downloadBase64 } from '@/lib/download';
import { date, inr } from '@/lib/format';
import { openRazorpayCheckout } from '@/lib/razorpay';

interface QuoteView {
  id: string;
  reference: string;
  status: WalkInQuoteDisplayStatus;
  supplier: string;
  customerName: string;
  pickup: string;
  delivery: string;
  lines: { description: string; taxableValue: number; ratePct: number; gst: number; total: number }[];
  totals: { taxable: number; gst: number; total: number };
  amountInr: number;
  validUntil: string;
  canPayOnline: boolean;
  paidAt?: string;
  invoiceNumber?: string;
  invoiceEmailedTo?: string;
  hasEmail: boolean;
}

type Msg = { tone: 'success' | 'error' | 'warning' | 'info'; text: string };
const contact = `Write to ${SUPPORT_CONTACT.email} or message us on WhatsApp at ${SUPPORT_CONTACT.phoneDisplay}.`;

/**
 * A walk-in customer's quote, opened from the link staff sent: pay online (Razorpay), then download the GST invoice or
 * have it e-mailed. The link's token is the only key; it is sent in request bodies, never in an API URL.
 */
export function PayQuote() {
  const params = useSearchParams();
  const id = params.get('q') ?? '';
  const token = params.get('t') ?? '';
  const [quote, setQuote] = useState<QuoteView>();
  const [loadError, setLoadError] = useState<string>();
  const [msg, setMsg] = useState<Msg>();
  const [state, setState] = useState<'idle' | 'paying' | 'confirming'>('idle');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState<'download' | 'email'>();
  const path = `/public/walk-in-quotes/${encodeURIComponent(id)}`;

  const incomplete = !id || !token;
  useEffect(() => {
    if (incomplete) return;
    api<QuoteView>(path, { realm: 'public', body: { token } })
      .then(setQuote)
      .catch((err) => setLoadError(err instanceof ApiError && err.status === 404 ? 'We could not find this quote. Please check the link, or ask us to send it again.' : 'We could not load your quote. Please try again in a moment.'));
  }, [incomplete, path, token]);

  if (incomplete) return <Alert tone="error">This payment link is incomplete. Please open the full link from your message. {contact}</Alert>;
  if (loadError) return <Alert tone="error">{loadError} {contact}</Alert>;
  if (!quote) return <Loading />;

  async function pay() {
    setMsg(undefined);
    setState('paying');
    try {
      const { checkout } = await api<{ checkout: ProviderCheckout }>(`${path}/checkout`, { realm: 'public', body: { token } });
      const result = await openRazorpayCheckout(checkout, { description: `Quote ${quote!.reference}`, name: quote!.customerName });
      if (!result) return; // closed by the customer
      setState('confirming');
      try {
        setQuote(await api<QuoteView>(`${path}/confirm`, { realm: 'public', body: { token, ...result } }));
        setMsg({ tone: 'success', text: 'Thank you, your payment is received.' });
      } catch {
        setMsg({ tone: 'warning', text: 'Your payment is being confirmed. Refresh this page in a minute to download your invoice.' });
      }
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof ApiError ? err.message : (err as Error).message });
    } finally {
      setState('idle');
    }
  }

  async function download() {
    setBusy('download'); setMsg(undefined);
    try {
      downloadBase64(await api<{ filename: string; contentType: string; contentBase64: string }>(`${path}/invoice`, { realm: 'public', body: { token } }));
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof ApiError ? err.message : 'The invoice could not be downloaded. Please try again.' });
    } finally { setBusy(undefined); }
  }

  async function sendEmail(e: React.FormEvent) {
    e.preventDefault();
    setBusy('email'); setMsg(undefined);
    try {
      setQuote(await api<QuoteView>(`${path}/email-invoice`, { realm: 'public', body: { token, email: email.trim() } }));
      setMsg({ tone: 'success', text: `Your invoice is on its way to ${email.trim()}.` });
      setEmail('');
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof ApiError ? err.message : 'The invoice could not be sent. Please try again.' });
    } finally { setBusy(undefined); }
  }

  const q = quote;
  return (
    <div className="space-y-6">
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm text-charcoal-600">Quote</p>
            <p className="font-mono text-lg font-semibold">{q.reference}</p>
            <p className="mt-1 text-sm">For {q.customerName}</p>
          </div>
          <div className="text-right">
            <p className="text-sm text-charcoal-600">Amount to pay</p>
            <p className="text-3xl font-bold">{inr(q.amountInr)}</p>
            <p className="text-xs text-charcoal-600">GST included</p>
          </div>
        </div>
        <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
          <div><dt className="text-charcoal-600">Pickup from</dt><dd>{q.pickup}</dd></div>
          <div><dt className="text-charcoal-600">Deliver to</dt><dd>{q.delivery}</dd></div>
        </dl>
        <div className="mt-5">
          <DataTable head={['Service', 'Amount', 'GST', 'Total']}>
            {q.lines.map((l, i) => (
              <tr key={i}>
                <Td label="Service">{l.description}</Td>
                <Td label="Amount">{inr(l.taxableValue)}</Td>
                <Td label="GST">{l.gst ? `${inr(l.gst)} (${l.ratePct}%)` : '—'}</Td>
                <Td label="Total">{inr(l.total)}</Td>
              </tr>
            ))}
            <tr className="font-semibold">
              <Td label="Service">Total</Td>
              <Td label="Amount">{inr(q.totals.taxable)}</Td>
              <Td label="GST">{inr(q.totals.gst)}</Td>
              <Td label="Total">{inr(q.totals.total)}</Td>
            </tr>
          </DataTable>
        </div>
        <p className="mt-3 text-xs text-charcoal-600">Quote from {q.supplier}.</p>
      </Card>

      {q.status === 'AWAITING_PAYMENT' && (
        <Card>
          {q.canPayOnline ? (
            <div className="space-y-3">
              <Button variant="accent" onClick={() => void pay()} loading={state !== 'idle'} disabled={state !== 'idle'}>
                {state === 'paying' ? 'Opening the payment window…' : state === 'confirming' ? 'Confirming your payment…' : `Pay ${inr(q.amountInr)}`}
              </Button>
              <p className="text-sm text-charcoal-600">Card, UPI, net banking or wallet, through Razorpay. This link works until {date(q.validUntil)}.</p>
            </div>
          ) : (
            <Alert tone="info">Online payment is not available right now. Please pay us directly. {contact}</Alert>
          )}
        </Card>
      )}
      {q.status === 'EXPIRED' && <Alert tone="warning">This payment link has expired. Please ask us for a new quote. {contact}</Alert>}
      {q.status === 'CANCELLED' && <Alert tone="warning">This quote was cancelled. {contact}</Alert>}

      {q.status === 'PAID' && (
        <Card>
          <h2 className="text-lg font-bold">Paid{q.paidAt ? ` on ${date(q.paidAt)}` : ''}</h2>
          <p className="mt-1 text-sm text-charcoal-700">
            {q.invoiceNumber ? <>Your GST invoice is <span className="font-mono font-semibold">{q.invoiceNumber}</span>.</> : 'Your GST invoice is ready to download.'}
            {q.invoiceEmailedTo ? ` We have e-mailed it to ${q.invoiceEmailedTo}.` : ''}
          </p>
          <div className="mt-4"><Button onClick={() => void download()} loading={busy === 'download'}>Download invoice (PDF)</Button></div>
          <form onSubmit={sendEmail} className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <Input label={q.invoiceEmailedTo ? 'Send it to another e-mail' : 'E-mail me the invoice'} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} autoComplete="email" />
            <Button type="submit" variant="secondary" loading={busy === 'email'}>Send invoice</Button>
          </form>
        </Card>
      )}
    </div>
  );
}
