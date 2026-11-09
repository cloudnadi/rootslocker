import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { adminApi, shot } from './helpers';

/**
 * F. Eligibility: garam masala, cosmetics (lipstick), power bank and ghee to Japan. Each shows a result whose headline matches the
 * rule that decides it.
 *
 * The seeded rules are all unverified (so every result starts as "We'll check this for you"). For each product the test marks the
 * rules that apply to it as verified (fixture, test data only), checks the headline against the deciding rule's kind and status, then puts
 * the rules back as unverified so other tests are not affected.
 */
type Kind = 'export' | 'import' | 'carrier';
interface RuleView { ruleId: string; version: number; ruleType: Kind; category: string; status: string; effectiveStatus: string; customerExplanation: string; verified: boolean }
interface Result { status: string; rules: Record<Kind, RuleView[]> }

const PRODUCTS = [
  { label: 'garam masala', text: 'MDH garam masala 100g' },
  { label: 'cosmetics (lipstick)', text: 'Maybelline lipstick' },
  { label: 'power bank', text: 'power bank 20000mAh' },
  { label: 'ghee', text: 'Patanjali cow ghee 1L' },
] as const;

const KINDS: Kind[] = ['export', 'import', 'carrier']; // the order the page names the deciding rule in
/** The headline wording the launch plan expects, written out here on purpose: a copy change must be a deliberate change to this table too. */
const headlines = {
  headline: {
    limited: { export: 'Allowed with limits: India’s export rules', import: 'Allowed with limits: {{country}}’s customs rules', carrier: 'Allowed with limits: carrier rules' },
    restricted: { export: 'India’s export rules restrict this', import: '{{country}}’s customs rules restrict this', carrier: 'Our carriers restrict this' },
    prohibited: { export: 'India doesn’t allow this to be exported', import: '{{country}} doesn’t allow this to be imported', carrier: 'Our carriers don’t accept this' },
  } as Record<string, Record<Kind, string>>,
  status: { allowed: 'Allowed', needs_review: 'We’ll check this for you' } as Record<string, string>,
};

/** What the headline should say for a result: the deciding rule's kind and status for limits and refusals, otherwise the status itself. */
function expectedHeadline(result: Result, country: string) {
  const s = result.status;
  if (s === 'limited' || s === 'restricted' || s === 'prohibited') {
    const kind = KINDS.find((k) => result.rules[k].some((r) => r.effectiveStatus === s));
    return { kind, text: kind ? headlines.headline[s]![kind].replace('{{country}}', country) : undefined };
  }
  return { kind: undefined, text: headlines.status[s] };
}

async function check(page: Page, text: string): Promise<Result> {
  await page.goto('/can-i-ship-this/?country=JP');
  await page.getByLabel('Product name, description or link').fill(text);
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/public/ship-check/classify') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Check this product' }).click(),
  ]);
  const body = (await res.json()) as { status: string; result: Result };
  expect(body.status, `the checker understood "${text}"`).toBe('OK');
  await expect(page.getByTestId('ship-check-result')).toBeVisible();
  return body.result;
}

async function setVerified(request: APIRequestContext, ruleId: string, verified: boolean) {
  const data = await adminApi<{ rules: (RuleView & Record<string, unknown>)[] }>(request, 'GET', '/admin/ship-check/data');
  const rule = data.rules.find((r) => r.ruleId === ruleId || (r as { id?: string }).id === ruleId)!;
  if (verified) await adminApi(request, 'POST', `/admin/ship-check/rules/${ruleId}/verify`, { expectedVersion: rule.version });
  else await adminApi(request, 'PUT', `/admin/ship-check/rules/${ruleId}`, { ...rule, expectedVersion: rule.version, verified: false, lastVerifiedDate: undefined });
}

for (const p of PRODUCTS) {
  test(`F. ${p.label} to Japan shows a headline that matches the rule that decides it`, async ({ page, request }, info) => {
    const before = await check(page, p.text);
    const ids = KINDS.flatMap((k) => before.rules[k].map((r) => r.ruleId));
    expect(ids.length, 'there are rules for this product').toBeGreaterThan(0);
    const wasVerified = new Map(KINDS.flatMap((k) => before.rules[k]).map((r) => [r.ruleId, r.verified]));
    try {
      for (const id of ids.filter((i) => !wasVerified.get(i))) await setVerified(request, id, true);
      const after = await check(page, p.text);
      const exp = expectedHeadline(after, 'Japan');
      expect(exp.text, `a headline for ${after.status}`).toBeTruthy();
      await expect(page.getByTestId('ship-check-status')).toHaveText(exp.text!);
      if (exp.kind) {
        await expect(page.getByTestId('ship-check-status')).toHaveAttribute('data-cause', exp.kind);
        // the rule that decided it is listed under its heading with the explanation the customer is meant to read
        const decider = after.rules[exp.kind].find((r) => r.effectiveStatus === after.status)!;
        await expect(page.getByTestId(`group-${exp.kind}`)).toContainText(decider.customerExplanation.slice(0, 40));
      }
      if (after.status === 'needs_review') {
        // Nothing failed: there is simply no verified Japan rule for this product, and the page says so rather than guessing.
        await expect(page.getByTestId('ship-check-result')).toContainText(/need to check this one for you|still confirming some of the rules|not sure which category|couldn’t match/);
        info.annotations.push({ type: 'defect', description: `DEF-02: ${p.label} to Japan has no verified Japan import rule in the seeded data, so customers get "We’ll check this for you" instead of an answer` });
      }
      info.annotations.push({ type: 'result', description: `${p.label}: ${after.status}${exp.kind ? ` (${exp.kind} rule)` : ''} → "${exp.text}"` });
      await shot(page, info, `F-${p.label.replace(/[^a-z]+/g, '-')}`);
    } finally {
      for (const id of ids.filter((i) => !wasVerified.get(i))) await setVerified(request, id, false);
    }
  });
}
