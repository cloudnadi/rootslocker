import { describe, expect, it } from 'vitest';
import type { EmailMessage, EmailSender } from '../integrations/email';
import { updateConfig } from '../services/config';
import { createQuoteRequest } from '../services/quote-requests';
import { createContactTicket } from '../services/support';
import { ADMIN, testDeps } from './helpers';

const quote = {
  name: 'Anita Rao', email: 'anita@example.com', originPin: '682001', destinationCountry: 'JP', destinationPostcode: '150-0001',
  actualWeightKg: 2, dimensionsCm: { lengthCm: 30, widthCm: 20, heightCm: 15 }, contents: 'GENERAL', contentsDescription: 'Sarees', service: 'EXPRESS', consent: true,
};

describe('website enquiry e-mails', () => {
  it('alerts the team (reply-to the customer) and acknowledges the customer', async () => {
    const { deps, email } = testDeps();
    await updateConfig(deps, { expectedVersion: 0, enquiryAlertEmails: ['ops@rootslocker.com', 'Founder@RootsLocker.com'] }, ADMIN);
    const res = await createQuoteRequest(deps, quote);
    expect(res.acknowledgementSent).toBe(true);
    const alerts = email.outbox.filter((m) => m.subject.startsWith('[RootsLocker] New shipping quote request'));
    expect(alerts.map((m) => m.to)).toEqual(['ops@rootslocker.com', 'founder@rootslocker.com']);
    expect(alerts[0]).toMatchObject({ replyTo: 'anita@example.com' });
    expect(alerts[0]!.text).toContain('Origin: India, Kerala, PIN 682001');
    expect(alerts[0]!.text).toContain('/admin/support/view/?id=');
    const ack = email.outbox.find((m) => m.to === 'anita@example.com')!;
    expect(ack.subject).toBe(`We received your shipping quote request — ${res.reference}`);
    expect(ack.text).toContain('Nothing has been charged');
  });

  it('acknowledges contact messages too, and can be switched off', async () => {
    const { deps, email } = testDeps();
    const res = await createContactTicket(deps, { name: 'Ravi', email: 'ravi@example.com', subject: 'Hello', message: 'Do you ship to Oslo?' });
    expect(res.acknowledgementSent).toBe(true);
    expect(email.outbox.map((m) => m.to)).toEqual(['ravi@example.com']); // no alert recipients configured yet
    await updateConfig(deps, { expectedVersion: 0, enquiryAcknowledgements: false }, ADMIN);
    expect((await createContactTicket(deps, { name: 'Ravi', email: 'ravi@example.com', subject: 'Again', message: 'Hi' })).acknowledgementSent).toBe(false);
    expect(email.outbox).toHaveLength(1);
  });

  it('records the contact topic on the ticket and in the team alert', async () => {
    const { deps, email } = testDeps();
    await updateConfig(deps, { expectedVersion: 0, enquiryAlertEmails: ['ops@rootslocker.com'] }, ADMIN);
    await createContactTicket(deps, { name: 'Ravi', email: 'ravi@example.com', subject: 'Sourcing', message: 'Need a handloom loom part', topic: 'sourcing' });
    const [ticket] = (await deps.repos.tickets.listAll({ limit: 5 })).items;
    const [msg] = await deps.repos.tickets.messages.list(ticket!.id);
    expect(msg!.body).toContain('Topic: Sourcing');
    expect(email.outbox.find((m) => m.to === 'ops@rootslocker.com')!.text).toContain('Topic: Sourcing');
    await expect(createContactTicket(deps, { name: 'Ravi', email: 'ravi@example.com', subject: 'x', message: 'y', topic: 'bogus' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('never fails the request when e-mail cannot be sent (e.g. SES sandbox)', async () => {
    const { deps } = testDeps();
    const failing: EmailSender = { send: async () => { throw new Error('MessageRejected: Email address is not verified'); } };
    const d = { ...deps, email: failing };
    await updateConfig(d, { expectedVersion: 0, enquiryAlertEmails: ['ops@rootslocker.com'] }, ADMIN);
    const res = await createQuoteRequest(d, quote);
    expect(res).toMatchObject({ reference: expect.stringMatching(/^Q-/), acknowledgementSent: false });
    expect((await d.repos.tickets.listAll({ limit: 5 })).items).toHaveLength(1);
  });

  it('keeps customer-supplied names out of e-mail headers', async () => {
    const { deps } = testDeps();
    const sent: EmailMessage[] = [];
    const d = { ...deps, email: { send: async (m: EmailMessage) => void sent.push(m) } };
    await updateConfig(d, { expectedVersion: 0, enquiryAlertEmails: ['ops@rootslocker.com'] }, ADMIN);
    await createQuoteRequest(d, { ...quote, name: 'Eve\r\nBcc: victim@example.com' });
    for (const m of sent) expect(m.subject).not.toMatch(/[\r\n]/);
  });
});
