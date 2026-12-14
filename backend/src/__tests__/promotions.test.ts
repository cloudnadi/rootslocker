import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { OutboxWhatsAppSender } from '../integrations/whatsapp';
import {
  createCampaign,
  getCampaign,
  handleWebhook,
  previewAudience,
  sendCampaign,
  verifyWebhook,
} from '../services/promotions';
import { ADMIN, customer, testDeps } from './helpers';

async function setup() {
  const wa = new OutboxWhatsAppSender();
  const t = testDeps(undefined, { whatsapp: wa });
  const deps = t.deps;
  const make = async (
    id: string,
    o: {
      phone?: string;
      whatsapp?: boolean;
      marketing?: boolean;
      country?: string;
      status?: 'ACTIVE' | 'SUSPENDED';
    },
  ) => {
    const p = await customer(deps, id, o.country ?? 'JP', 'JPY', false);
    await deps.repos.users.save({
      ...p,
      phone: o.phone,
      status: o.status ?? 'ACTIVE',
      notificationPreferences: {
        ...p.notificationPreferences,
        whatsapp: o.whatsapp ?? true,
        marketing: o.marketing ?? true,
      },
    });
  };
  await make('a', { phone: '+81 90 1111 2222' });
  await make('b', { phone: '+91 79949 72262', country: 'IN' });
  await make('nomkt', { phone: '+81 90 3333 4444', marketing: false });
  await make('nowa', { phone: '+81 90 5555 6666', whatsapp: false });
  await make('nophone', {});
  await make('susp', { phone: '+81 90 7777 8888', status: 'SUSPENDED' });
  return { deps, wa };
}
const input = { name: 'Diwali', templateName: 'diwali_offer', params: ['Hi {{name}}', '10% off'] };

describe('promotions audience', () => {
  it('includes only active customers who opted in to WhatsApp and marketing and have a valid number', async () => {
    const { deps } = await setup();
    expect((await previewAudience(deps)).audience).toBe(2);
    expect((await previewAudience(deps, ['in'])).audience).toBe(1);
  });
});

describe('sending a campaign', () => {
  it('sends the marketing template with a personalised first name, once per customer', async () => {
    const { deps, wa } = await setup();
    const c = await createCampaign(deps, input, ADMIN);
    const res = await sendCampaign(deps, c.id, ADMIN);
    expect(res.attempted).toBe(2);
    expect(res.campaign.status).toBe('SENT');
    expect(wa.templates.map((m) => m.to).sort()).toEqual(['819011112222', '917994972262']);
    expect(wa.templates[0]!.templateName).toBe('diwali_offer');
    expect(wa.templates.map((m) => m.parameters[0])).toContain('Hi Customer');
    await expect(sendCampaign(deps, c.id, ADMIN)).rejects.toThrow(/already been sent/);
    expect(wa.templates).toHaveLength(2);
  });

  it('records rejected numbers and does not retry them', async () => {
    const { deps, wa } = await setup();
    wa.rejected.add('917994972262');
    const c = await createCampaign(deps, input, ADMIN);
    const { campaign } = await sendCampaign(deps, c.id, ADMIN);
    expect(campaign.delivered).toHaveLength(1);
    expect(campaign.failed).toEqual([
      { userId: 'b', reason: expect.stringContaining('not on WhatsApp') },
    ]);
  });

  it('refuses a send that is already in progress, and takes over a stale one', async () => {
    const { deps, wa } = await setup();
    const c = await createCampaign(deps, input, ADMIN);
    await deps.repos.promoCampaigns.save({
      ...c,
      status: 'SENDING',
      sendingSince: deps.clock.now().toISOString(),
    });
    await expect(sendCampaign(deps, c.id, ADMIN)).rejects.toThrow(/already being sent/);
    await deps.repos.promoCampaigns.save({
      ...(await deps.repos.promoCampaigns.getOrThrow(c.id)),
      sendingSince: '2026-09-01T08:00:00.000Z',
    });
    await sendCampaign(deps, c.id, ADMIN);
    expect(wa.templates).toHaveLength(2);
  });

  it('reports a clear error when WhatsApp is not configured, and validates input', async () => {
    const { deps } = await setup();
    const c = await createCampaign(deps, input, ADMIN);
    await expect(sendCampaign({ ...deps, whatsapp: undefined }, c.id, ADMIN)).rejects.toThrow(
      /not configured/,
    );
    await expect(
      createCampaign(deps, { ...input, templateName: 'Bad Name!' }, ADMIN),
    ).rejects.toThrow();
    expect((await getCampaign(deps, c.id)).audience).toBe(2);
  });
});

describe('WhatsApp webhook', () => {
  const sign = (body: string, secret = 'local-app-secret') => ({
    'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`,
  });
  const stop = (from: string, text = 'STOP') =>
    JSON.stringify({
      entry: [
        { changes: [{ value: { messages: [{ from, type: 'text', text: { body: text } }] } }] },
      ],
    });

  it('turns marketing off for the customer who replied STOP, and only them', async () => {
    const { deps } = await setup();
    const body = stop('917994972262', ' stop. ');
    expect(await handleWebhook(deps, sign(body), body)).toEqual({ received: true, optedOut: 1 });
    expect((await deps.repos.users.getOrThrow('b')).notificationPreferences.marketing).toBe(false);
    expect((await deps.repos.users.getOrThrow('a')).notificationPreferences.marketing).toBe(true);
    expect((await previewAudience(deps)).audience).toBe(1);
  });
  it('ignores other messages', async () => {
    const { deps } = await setup();
    const body = stop('917994972262', 'Where is my parcel?');
    expect((await handleWebhook(deps, sign(body), body)).optedOut).toBe(0);
  });
  it('rejects a bad or missing signature without changing anything', async () => {
    const { deps } = await setup();
    const body = stop('917994972262');
    await expect(handleWebhook(deps, sign(body, 'wrong'), body)).rejects.toThrow(/signature/);
    await expect(handleWebhook(deps, {}, body)).rejects.toThrow(/signature/);
    expect((await deps.repos.users.getOrThrow('b')).notificationPreferences.marketing).toBe(true);
  });
  it('answers the subscription handshake only for the right token', async () => {
    const { deps } = await setup();
    expect(
      await verifyWebhook(deps, {
        'hub.mode': 'subscribe',
        'hub.verify_token': 'local-verify-token',
        'hub.challenge': '12345',
      }),
    ).toBe(12345);
    await expect(
      verifyWebhook(deps, {
        'hub.mode': 'subscribe',
        'hub.verify_token': 'nope',
        'hub.challenge': '1',
      }),
    ).rejects.toThrow();
  });
});
