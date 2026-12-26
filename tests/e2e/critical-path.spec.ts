import { expect, test, type Browser, type Page } from '@playwright/test';
import { adminNavLink } from './admin-nav';

/**
 * Minimum critical E2E (UI-driven, two roles):
 * Register → Verify → Login → Address → Locker → Shopping request → Admin quotation →
 * Approve → Payment → Purchase → Receive → Consolidation → Shipping quotation → Payment →
 * Shipment → Tracking → Delivered.
 */
test.describe.configure({ mode: 'serial' });

const email = `e2e-${Date.now()}@example.com`;
const password = 'Str0ng!Passw0rd';
let customer: Page;
let admin: Page;
let lockerId = '';

async function adminLogin(browser: Browser) {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: /Super Admin/ }).click();
  await expect(page.getByRole('heading', { name: 'Operations overview' })).toBeVisible();
  return page;
}

test.beforeAll(async ({ browser }) => {
  customer = await (await browser.newContext()).newPage();
  admin = await adminLogin(browser);
});

test('customer registers, verifies email and completes onboarding', async () => {
  await customer.goto('/register/');
  await customer.getByLabel('Full name').fill('Priya E2E');
  await customer.getByLabel('Email').fill(email);
  await customer.getByLabel('Country you live in').selectOption('JP');
  await customer.getByLabel('Phone number').fill('+81 90 5555 0000');
  await customer.getByLabel('Password', { exact: true }).fill(password);
  await customer.getByLabel('Confirm password').fill(password);
  await customer.getByLabel(/I agree to the Terms/).check();
  await customer.getByRole('button', { name: 'Get my free India address' }).click();

  await expect(customer.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  await customer.getByLabel('Verification code').fill('123456');
  await customer.getByRole('button', { name: 'Verify email' }).click();

  // Both addresses are required: billing first (the address on invoices), then shipping.
  await expect(customer.getByRole('heading', { name: 'Your billing address' })).toBeVisible();
  await customer.getByLabel('Recipient name').fill('Priya E2E');
  await customer.getByLabel('Postal code').fill('150-0001');
  await customer.getByLabel('Address line 1').fill('2-2-2 Billing-cho');
  await customer.getByLabel('City').fill('Shibuya-ku');
  await customer.getByLabel('Prefecture').fill('Tokyo');
  await customer.getByLabel('Phone').fill('+81 90 1234 5678');
  await customer.getByRole('button', { name: 'Save' }).click();

  await expect(customer.getByRole('heading', { name: 'Where should we ship your parcels?' })).toBeVisible();
  // BUG-016: only countries we ship to, plus India for domestic addresses.
  const countries = await customer.getByLabel('Country', { exact: true }).locator('option:not([disabled])').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  expect(countries).toHaveLength(29);
  expect(countries).toEqual(expect.arrayContaining(['JP', 'US', 'DE', 'IN']));
  for (const notServed of ['AT', 'PT', 'GR', 'DK']) expect(countries).not.toContain(notServed);
  await expect(customer.getByLabel('Country', { exact: true })).toHaveValue('JP'); // the customer's own country
  await customer.getByLabel('Recipient name').fill('Priya E2E');
  await customer.getByLabel('Postal code').fill('150-0001');
  await customer.getByLabel('Address line 1').fill('1-1-1 Jingumae');
  await customer.getByLabel('City').fill('Shibuya-ku');
  await customer.getByLabel('Prefecture').fill('Tokyo');
  await customer.getByLabel('Phone').fill('+81 90 1234 5678');
  await customer.getByRole('button', { name: 'Save' }).click();
  await customer.getByRole('button', { name: 'Go to my dashboard' }).click();
  await expect(customer.getByRole('heading', { name: /Namaste, Priya/ })).toBeVisible();
});

test('customer views locker address and ID', async () => {
  await customer.getByRole('navigation', { name: 'Account' }).first().getByRole('link', { name: 'My Locker' }).click();
  lockerId = (await customer.getByTestId('locker-id').textContent())!.trim();
  expect(lockerId).toMatch(/^ROOTS-\d{6}$/);
  // The hub's phone is labelled for couriers; help always points to the one support number.
  await expect(customer.getByText('Hub phone (couriers only)')).toBeVisible();
  await expect(customer.getByTestId('hub-phone-note').getByRole('link', { name: '+91 79949 72262' })).toHaveAttribute('href', /^https:\/\/wa\.me\/917994972262/);
  await expect(customer.getByRole('button', { name: 'Copy Address' })).toBeVisible();
  await expect(customer.getByRole('button', { name: 'Copy Locker ID' })).toBeVisible();
});

test('customer submits a personal shopping request', async () => {
  await customer.goto('/account/shopping-requests/new/');
  await customer.getByLabel('Product name').fill('Kanjivaram silk saree');
  await customer.getByLabel('Product link').fill('https://example.com/saree');
  await customer.getByLabel('Colour').fill('Maroon');
  await customer.getByLabel('Maximum budget (INR)').fill('12000');
  await customer.getByLabel('Notes', { exact: false }).first().fill('I want this saree from this website.');
  await customer.getByRole('button', { name: 'Submit request' }).click();
  await expect(customer.getByText(/Request SR-\w+ submitted/)).toBeVisible();
});

test('admin reviews the request and sends a quotation', async () => {
  await admin.goto('/admin/shopping-requests/');
  await admin.getByRole('link', { name: /^SR-/ }).first().click();
  await expect(admin.getByRole('heading', { name: /Request SR-/ })).toBeVisible();
  await admin.getByLabel('Move to').selectOption('REVIEWING');
  await admin.getByRole('button', { name: 'Update status' }).click();
  await expect(admin.getByText('Create quotation')).toBeVisible();
  await admin.getByLabel('Product price (₹)').fill('11500');
  await admin.getByLabel('India domestic shipping (₹)').fill('150');
  await expect(admin.getByText('Total (INR)')).toBeVisible();
  await admin.getByRole('button', { name: 'Create & send to customer' }).click();
  await expect(admin.getByText('Quotation saved.')).toBeVisible();
});

test('customer approves the quotation with explicit confirmation', async () => {
  await customer.goto('/account/quotations/');
  await customer.getByRole('link', { name: /^Q-/ }).first().click();
  // Shop prices include GST as expected; the final shop bill may differ by ±5% and goes on the final bill.
  await expect(customer.getByText('Product price (incl. GST, as expected)')).toBeVisible();
  await expect(customer.getByTestId('shopper-price-note')).toContainText('±5%');
  await customer.getByRole('button', { name: 'Approve & Pay' }).click();
  const confirm = customer.getByRole('button', { name: 'Confirm approval' });
  await expect(confirm).toBeDisabled();
  await customer.getByLabel(/I accept the Personal Shopping Terms/).check();
  await confirm.click();
  await expect(customer.getByRole('heading', { name: 'Payments' })).toBeVisible();
  await expect(customer.getByText('Pending').first()).toBeVisible();
});

test('the payment links to its quotation and shopping request, and each links back to the payment', async () => {
  await customer.goto('/account/payments/');
  const card = customer.getByRole('listitem').filter({ has: customer.getByTestId('payment-related') }).first();
  const related = card.getByTestId('payment-related');
  await expect(related).toContainText(/Quotation Q-/);
  await expect(related).toContainText(/Shopping request SR-/);
  await related.getByRole('link', { name: /^Q-/ }).click();
  await expect(customer.getByTestId('related-payments')).toContainText('Payment');
  await customer.getByTestId('related-payments').getByRole('link').first().click();
  await expect(customer).toHaveURL(/\/account\/payments\/#payment-/);
  await customer.goBack();
  await customer.getByTestId('quotation-subject-link').getByRole('link').click();
  await expect(customer.getByRole('heading', { name: /^Request SR-/ })).toBeVisible();
  await expect(customer.getByTestId('related-payments')).toBeVisible();
});

test('a quotation row opens to its cost breakdown', async () => {
  await customer.goto('/account/quotations/');
  const row = customer.locator('details').first();
  await expect(row.getByText('Equivalent in INR')).toBeHidden();
  await row.getByText('Cost breakdown').click();
  await expect(row.getByText('Equivalent in INR')).toBeVisible();
  await expect(row.getByRole('row').first()).toBeVisible();
});

async function recordFirstPendingPayment() {
  await admin.goto('/admin/payments/');
  await admin.getByRole('button', { name: 'Record' }).first().click();
  await admin.getByLabel('Provider / bank reference').fill('BANK-E2E');
  await admin.getByRole('button', { name: 'Confirm' }).click();
  await expect(admin.getByText('Recorded and audited.')).toBeVisible();
}

test('finance records payment; agent purchases; operations receives the package', async () => {
  await recordFirstPendingPayment();

  await admin.goto('/admin/shopping-requests/');
  await admin.getByLabel('Status').selectOption('');
  await admin.getByRole('link', { name: /^SR-/ }).first().click();
  await admin.waitForURL(/shopping-requests\/view\/\?id=/);
  const srId = new URL(admin.url()).searchParams.get('id')!;
  await admin.getByLabel('Move to').selectOption('PURCHASE_IN_PROGRESS');
  await admin.getByRole('button', { name: 'Update status' }).click();
  await admin.getByLabel('Supplier', { exact: true }).fill('Sample Silks Chennai');
  await admin.getByLabel('Total paid (₹)').fill('11500');
  await admin.getByRole('button', { name: 'Record purchases' }).click();
  await expect(admin.getByText(/Purchase.*Sample Silks Chennai/).or(admin.getByText(/Sample Silks Chennai · /)).first()).toBeVisible();
  // The shop invoice and a photo of what was bought, then the shop bill: ₹11,800 against ₹11,500 quoted (+2.6%).
  const pdf = Buffer.from('%PDF-1.7\n%âãÏÓ\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await admin.getByLabel('Add shop invoice').setInputFiles({ name: 'invoice.pdf', mimeType: 'application/pdf', buffer: pdf });
  await expect(admin.getByText('Invoice added. The customer can see it on their request.')).toBeVisible();
  await admin.getByLabel('Add photos').setInputFiles({ name: 'saree.png', mimeType: 'image/png', buffer: photo });
  await expect(admin.getByText('Photos added. The customer can see them on their request.')).toBeVisible();
  await admin.getByLabel('Total of the shop bills, incl. GST (₹)').fill('11800');
  await admin.getByRole('button', { name: 'Record shop bill' }).click();
  await expect(admin.getByTestId('price-difference')).toContainText('+₹300');
  await admin.getByLabel('Move to').selectOption('PURCHASED');
  await admin.getByRole('button', { name: 'Update status' }).click();

  await admin.goto(`/admin/lockers/receive/?locker=${lockerId}`);
  await admin.getByLabel('Personal shopper request ID').fill(srId);
  await admin.getByLabel('Product description').fill('Kanjivaram silk saree');
  await admin.getByLabel('Weight (grams)').fill('950');
  await admin.getByLabel('Length (cm)').fill('35');
  await admin.getByLabel('Width (cm)').fill('28');
  await admin.getByLabel('Height (cm)').fill('6');
  await admin.getByLabel('Condition').selectOption('GOOD');
  // A parcel cannot be received without a photo (or a reason).
  await admin.getByRole('button', { name: 'Receive package' }).click();
  await expect(admin.getByText('Add at least one photo of the parcel')).toBeVisible();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await admin.getByTestId('receive-photos').locator('input[type=file]').setInputFiles({ name: 'parcel.png', mimeType: 'image/png', buffer: png });
  await admin.getByRole('button', { name: 'Receive package' }).click();
  await expect(admin.getByText('Package received. The customer has been notified.')).toBeVisible();
});

test('customer sees the shop invoice, the photos and the price difference on the request', async () => {
  await customer.goto('/account/shopping-requests/');
  await customer.getByRole('link', { name: /^SR-/ }).first().click();
  await expect(customer.getByRole('heading', { name: 'What we bought' })).toBeVisible();
  await expect(customer.getByTestId('price-difference')).toContainText('₹300 will be added to your final bill.');
  await expect(customer.getByRole('link', { name: 'Invoice 1 (PDF)' })).toBeVisible();
  await expect(customer.getByAltText('Photo 1 of your purchased items')).toBeVisible();
});

test('customer sees the item and requests consolidated shipping', async () => {
  await customer.goto('/account/locker/');
  await expect(customer.getByRole('link', { name: 'Kanjivaram silk saree' })).toBeVisible();
  await customer.getByRole('checkbox', { name: /Kanjivaram silk saree/ }).check();
  await customer.getByRole('button', { name: 'Request shipping' }).click();
  await expect(customer.getByRole('heading', { name: 'Request consolidation & shipping' })).toBeVisible();
  await expect(customer.getByText(/Eligibility check pending/).first()).toBeVisible();
  await customer.getByLabel('I understand the shipping warnings above').check();
  await customer.getByRole('button', { name: 'Request shipping quote', exact: true }).click();
  await expect(customer.getByText(/Shipping request SH-\w+ received/)).toBeVisible();

  // The item page names the shipment it now belongs to, with that shipment's own status.
  await customer.goto('/account/locker/');
  await customer.getByRole('link', { name: 'Kanjivaram silk saree' }).click();
  const shipmentRow = customer.getByTestId('item-shipment');
  await expect(shipmentRow).toContainText(/SH-\w+/);
  await expect(shipmentRow).toContainText('Shipping requested');
  await expect(shipmentRow).toContainText('This item moves with its shipment.');
});

test('operations quotes the shipment; customer approves; payment recorded', async () => {
  await admin.goto('/admin/shipments/');
  await admin.getByRole('link', { name: /^SH-/ }).first().click();
  await admin.getByLabel('Move to').selectOption('PREPARING');
  await admin.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(admin.getByText('Create quotation')).toBeVisible();
  await admin.getByLabel('International shipping (₹)').fill('2900');
  await admin.getByLabel('Carrier', { exact: true }).first().selectOption('INDIA_POST');
  await admin.getByRole('button', { name: 'Create & send to customer' }).click();
  await expect(admin.getByText('Quotation saved.')).toBeVisible();

  await customer.goto('/account/shipments/');
  await customer.getByRole('link', { name: /^SH-/ }).first().click();
  await customer.getByRole('link', { name: 'Approve & Pay' }).click();
  // The Personal Shopper price difference is on this final bill.
  await expect(customer.getByText(/Personal Shopper price difference \(SR-\w+\): shop bill ₹11,800, quoted ₹11,500/)).toBeVisible();
  await expect(customer.getByTestId('price-adjustment-note')).toBeVisible();
  await customer.getByRole('button', { name: 'Approve & Pay' }).click();
  await customer.getByLabel(/I accept the Personal Shopping Terms/).check();
  await customer.getByRole('button', { name: 'Confirm approval' }).click();
  await expect(customer.getByRole('heading', { name: 'Payments' })).toBeVisible();

  await recordFirstPendingPayment();
});

test('operations packs, labels and ships; customer tracks to delivery', async () => {
  await admin.goto('/admin/shipments/');
  await admin.getByLabel('Status').selectOption('PAID');
  await admin.getByRole('link', { name: /^SH-/ }).first().click();
  await admin.getByLabel('Packed weight (g)').fill('1100');
  await admin.getByLabel('Length (cm)').fill('36');
  await admin.getByLabel('Width (cm)').fill('29');
  await admin.getByLabel('Height (cm)').fill('8');
  await admin.getByLabel('Tracking number').fill('JD014600003RU');
  await admin.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByText('Shipment updated.')).toBeVisible();

  for (const status of ['PACKED', 'LABEL_CREATED', 'PICKED_UP', 'IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED']) {
    await admin.getByLabel('Move to').selectOption(status);
    await admin.getByRole('button', { name: 'Update', exact: true }).click();
    await expect(admin.getByText('Shipment updated.')).toBeVisible();
    // The "updated" message of the previous step may still be showing: wait until this step is in the event list.
    await expect(admin.getByText(`Status updated to ${status.replace(/_/g, ' ').toLowerCase()}`)).toBeVisible();
  }

  await customer.goto('/account/shipments/');
  await customer.getByRole('link', { name: /^SH-/ }).first().click();
  await expect(customer.getByText('Delivered — enjoy!')).toBeVisible();
  await expect(customer.getByText('JD014600003RU')).toBeVisible();
  // What was paid, the carrier's tracking page, and times that name their time zone.
  await expect(customer.getByTestId('shipment-price')).toContainText(/paid \d{1,2} \w{3} \d{4}, \d{2}:\d{2} \S+/);
  await expect(customer.getByText('Amount paid')).toBeVisible();
  // Shipped with India Post (chosen above): its public tracking page, which takes the number on the page itself.
  await expect(customer.getByTestId('shipment-tracking').getByRole('link', { name: 'JD014600003RU' })).toHaveAttribute('href', /indiapost\.gov\.in/);
  await expect(customer.locator('time').first()).toHaveText(/\d{2}:\d{2} (IST|GMT([+-]\d+(:\d+)?)?|UTC)$/);
  // One timeline, latest first, each step once.
  const timeline = customer.getByTestId('shipment-timeline');
  await expect(timeline).toContainText('Label created');
  await expect(timeline.getByText(/^Delivered/)).toHaveCount(1);
  await expect(timeline.getByRole('listitem').first()).toContainText('Delivered');

  // …and the item follows: its page shows the delivered shipment.
  await customer.goto('/account/locker/');
  await expect(customer.getByTestId('ready-section')).not.toContainText('Kanjivaram silk saree'); // shipped items leave "Ready to ship"…
  await customer.getByTestId('history-section').locator('summary').click(); // …and wait in the collapsed History
  await customer.getByRole('link', { name: 'Kanjivaram silk saree' }).click();
  await expect(customer.getByTestId('item-shipment')).toContainText('Delivered');

  await customer.goto('/account/notifications/');
  await expect(customer.getByText('Delivered!')).toBeVisible();
});

test('the shipment shows its shopping request and one combined margin', async () => {
  await admin.goto('/admin/shipments/');
  await admin.getByLabel('Status').selectOption('DELIVERED');
  await admin.getByRole('link', { name: /^SH-/ }).first().click();
  const linked = admin.getByRole('heading', { name: 'Shopping requests in this shipment' }).locator('..');
  await expect(linked).toContainText('Kanjivaram silk saree');
  const combined = admin.getByRole('region', { name: 'Combined margin' });
  await expect(combined.getByText('none recorded')).toHaveCount(2);
  await expect(admin.getByText(/No cost is recorded for SH-\w+, SR-\w+/)).toBeVisible();

  const addCost = async (amount: string, what: string) => {
    await admin.getByLabel('Amount (₹)').fill(amount);
    await admin.getByLabel('What was it for?').fill(what);
    await admin.getByRole('button', { name: 'Add cost' }).click();
    await expect(admin.getByText(new RegExp(`· ${what}$`))).toBeVisible();
  };
  await addCost('2500', 'Courier bill');
  await linked.getByRole('link', { name: /^SR-/ }).click();
  await expect(admin.getByRole('heading', { name: /^Request SR-/ })).toBeVisible();
  await addCost('11800', 'Saree from the shop');
  await admin.goBack();
  await expect(admin.getByText('Costs are missing')).toHaveCount(0);
  await expect(combined).toContainText('₹14,300'); // 2,500 + 11,800

  await (await adminNavLink(admin, 'Costing & margin')).click();
  const row = admin.getByRole('row').filter({ hasText: /SH-\w+.*SR-\w+/ });
  await expect(row).toContainText('₹14,300');
});
