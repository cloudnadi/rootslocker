import { describe, expect, it } from 'vitest';
import { createQuoteRequest } from '../services/quote-requests';
import { testDeps } from './helpers';

const valid = {
  name: 'Anita Rao',
  email: 'Anita@Example.com',
  phone: '',
  originPin: '682001',
  destinationCountry: 'JP',
  destinationPostcode: '150-0001',
  actualWeightKg: 2,
  dimensionsCm: { lengthCm: 30, widthCm: 20, heightCm: 15 },
  contents: 'CLOTHING_TEXTILES',
  contentsDescription: 'Two cotton sarees',
  service: 'COMPARE',
  consent: true,
};

describe('shipping quote requests', () => {
  it('stores a validated request as a SHIPPING_QUOTE ticket with the estimate that was shown', async () => {
    const { deps } = testDeps();
    const { reference } = await createQuoteRequest(deps, valid);
    expect(reference).toMatch(/^Q-/);
    const [ticket] = (await deps.repos.tickets.listAll({ limit: 5 })).items;
    expect(ticket).toMatchObject({ category: 'SHIPPING_QUOTE', guestEmail: 'anita@example.com', ticketNumber: reference });
    const [msg] = await deps.repos.tickets.messages.list(ticket!.id);
    expect(msg!.body).toContain('Origin: India, Kerala, PIN 682001');
    // 2 kg to Japan has an India Post EMS rate on file; a destination without Economy data says "quote required".
    expect(msg!.body).toContain('ECONOMY: verified_quote');
    // The test stage may show the (labelled) public benchmark.
    expect(msg!.body).toContain('EXPRESS: verified_quote'); // the contracted FedEx rate comes first
  });

  it('accepts any enabled destination, including the European Union member states', async () => {
    const { deps } = testDeps();
    const { reference } = await createQuoteRequest(deps, { ...valid, destinationCountry: 'de', destinationPostcode: '10115' });
    expect(reference).toMatch(/^Q-/);
    const [ticket] = (await deps.repos.tickets.listAll({ limit: 5 })).items;
    const [msg] = await deps.repos.tickets.messages.list(ticket!.id);
    expect(msg!.body).toContain('Destination: Germany, 10115');
    expect(msg!.body).toContain('EXPRESS: verified_quote'); // Germany is FedEx zone F
  });

  it('asks for a quote, and never guesses, for a weight beyond the rate card', async () => {
    const { deps } = testDeps();
    await createQuoteRequest(deps, { ...valid, actualWeightKg: 40 });
    const [ticket] = (await deps.repos.tickets.listAll({ limit: 5 })).items;
    const [msg] = await deps.repos.tickets.messages.list(ticket!.id);
    expect(msg!.body).toContain('EXPRESS: quote required');
  });

  it('rejects a destination that is not enabled in the configuration', async () => {
    const { deps } = testDeps();
    await expect(createQuoteRequest(deps, { ...valid, destinationCountry: 'ZZ' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('rejects invalid input, missing consent and bots', async () => {
    const { deps } = testDeps();
    await expect(createQuoteRequest(deps, { ...valid, consent: false })).rejects.toMatchObject({ statusCode: 400 });
    await expect(createQuoteRequest(deps, { ...valid, originPin: '12' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(createQuoteRequest(deps, { ...valid, destinationPostcode: 'nope' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(createQuoteRequest(deps, { ...valid, destinationPostcode: undefined })).rejects.toMatchObject({ statusCode: 400 });
    await expect(createQuoteRequest(deps, { ...valid, dimensionsCm: { lengthCm: 0, widthCm: 1, heightCm: 1 } })).rejects.toMatchObject({ statusCode: 400 });
    await expect(createQuoteRequest(deps, { ...valid, destinationCountry: 'IN' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(createQuoteRequest(deps, { ...valid, website: 'http://spam' })).rejects.toMatchObject({ statusCode: 400 });
    // UAE has no postcodes.
    await expect(createQuoteRequest(deps, { ...valid, destinationCountry: 'AE', destinationPostcode: undefined })).resolves.toHaveProperty('reference');
  });
});
