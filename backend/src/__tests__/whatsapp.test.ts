import { describe, expect, it } from 'vitest';
import {
  OutboxWhatsAppSender,
  WhatsAppCloudSender,
  isConfigured,
  toWhatsAppNumber,
  whatsappCredentialLoader,
} from '../integrations/whatsapp';
import { notify } from '../services/notifications';
import { customer, testDeps } from './helpers';

const CREDS = { accessToken: 'tok_test', phoneNumberId: '12345' };

function fakeApi(status = 200) {
  const calls: Array<{ url: string; auth: string; body: Record<string, unknown> }> = [];
  const http = (async (url: string, init: { body: string; headers: Record<string, string> }) => {
    calls.push({
      url,
      auth: init.headers.authorization!,
      body: JSON.parse(init.body) as Record<string, unknown>,
    });
    return new Response(
      JSON.stringify(
        status === 200
          ? { messages: [{ id: 'wamid.1' }] }
          : { error: { message: 'bad', code: 131047 } },
      ),
      { status },
    );
  }) as unknown as typeof fetch;
  return { http, calls };
}

describe('toWhatsAppNumber', () => {
  it('normalises common formats', () => {
    expect(toWhatsAppNumber('+91 79949 72262')).toBe('917994972262');
    expect(toWhatsAppNumber('0091-7994972262')).toBe('917994972262');
    expect(toWhatsAppNumber('7994972262')).toBe('917994972262');
    expect(toWhatsAppNumber('+81 90 1234 5678')).toBe('819012345678');
  });
  it('rejects numbers that cannot work', () => {
    expect(toWhatsAppNumber(undefined)).toBeUndefined();
    expect(toWhatsAppNumber('12345')).toBeUndefined();
    expect(toWhatsAppNumber('+0123456789012')).toBeUndefined();
  });
});

describe('credentials', () => {
  it('treats placeholders as not configured', () => {
    expect(isConfigured({ accessToken: 'PLACEHOLDER', phoneNumberId: '1' })).toBe(false);
    expect(isConfigured(CREDS)).toBe(true);
  });
  it('reads env vars, and returns nothing when no source is set', async () => {
    expect(whatsappCredentialLoader({})).toBeUndefined();
    expect(
      await whatsappCredentialLoader({
        WHATSAPP_ACCESS_TOKEN: 'a',
        WHATSAPP_PHONE_NUMBER_ID: 'b',
      })!(),
    ).toEqual({ accessToken: 'a', phoneNumberId: 'b' });
  });
});

describe('WhatsAppCloudSender', () => {
  it('posts the approved template with title and message as parameters', async () => {
    const api = fakeApi();
    const sender = new WhatsAppCloudSender(async () => CREDS, undefined, api.http);
    await sender.send({
      user: { phone: '+91 79949 72262' } as never,
      subject: 'Delivered!',
      body: 'Line 1\nLine 2',
      event: 'SHIPMENT_DELIVERED',
    });
    expect(api.calls[0]!.url).toBe('https://graph.facebook.com/v21.0/12345/messages');
    expect(api.calls[0]!.auth).toBe('Bearer tok_test');
    expect(api.calls[0]!.body).toMatchObject({
      to: '917994972262',
      type: 'template',
      template: {
        name: 'rootslocker_update',
        components: [
          { type: 'body', parameters: [{ text: 'Delivered!' }, { text: 'Line 1 Line 2' }] },
        ],
      },
    });
  });
  it('throws on API errors, without leaking the token', async () => {
    const sender = new WhatsAppCloudSender(async () => CREDS, undefined, fakeApi(400).http);
    await expect(
      sender.send({
        user: { phone: '7994972262' } as never,
        subject: 's',
        body: 'b',
        event: 'ACCOUNT_CREATED',
      }),
    ).rejects.toThrow(/WhatsApp API 400: bad/);
  });
  it('throws when unconfigured or the customer has no number, without calling Meta', async () => {
    const api = fakeApi();
    await expect(
      new WhatsAppCloudSender(async () => null, undefined, api.http).send({
        user: { phone: '7994972262' } as never,
        subject: 's',
        body: 'b',
        event: 'ACCOUNT_CREATED',
      }),
    ).rejects.toThrow(/not configured/);
    await expect(
      new WhatsAppCloudSender(async () => CREDS, undefined, api.http).send({
        user: {} as never,
        subject: 's',
        body: 'b',
        event: 'ACCOUNT_CREATED',
      }),
    ).rejects.toThrow(/valid WhatsApp number/);
    expect(api.calls).toHaveLength(0);
  });
});

describe('notify() over WhatsApp', () => {
  async function setup(optIn: boolean) {
    const t = testDeps();
    const outbox = new OutboxWhatsAppSender();
    const deps = { ...t.deps, extraChannels: [outbox] };
    const profile = await customer(deps, 'u1', 'IN', 'INR');
    await deps.repos.users.save({
      ...profile,
      phone: '+91 79949 72262',
      notificationPreferences: { ...profile.notificationPreferences, whatsapp: optIn },
    });
    return { deps, outbox };
  }
  it('sends only to customers who opted in', async () => {
    const on = await setup(true);
    const n = await notify(on.deps, 'u1', 'SHIPMENT_DELIVERED', { shipmentNumber: 'SHP-1' });
    expect(on.outbox.outbox).toHaveLength(1);
    expect(on.outbox.outbox[0]!.body).toContain('SHP-1');
    expect(n!.channels).toContain('WHATSAPP');
    const off = await setup(false);
    await notify(off.deps, 'u1', 'SHIPMENT_DELIVERED', { shipmentNumber: 'SHP-1' });
    expect(off.outbox.outbox).toHaveLength(0);
  });
});
