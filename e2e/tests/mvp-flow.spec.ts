import { expect, test, type Locator, type Page } from '@playwright/test';
import { createOrganization, newUser, runId, signIn, signUp } from '../support/flows.js';

/**
 * The MVP path, as an organization owner would walk it:
 * project → building → units → payment plan → lead → customer → hold → confirm booking →
 * demand → payment → receipt PDF. Then a second organization must not see any of it.
 *
 * Steps share one signed-in page and run in order; a failed step skips the rest.
 */
test.describe.configure({ mode: 'serial' });

const owner = newUser('Owner');
const orgName = `E2E Homes ${runId}`;
const buyer = { name: `Asha Buyer ${runId}`, phone: '98123 45678' };

let page: Page;
let slug = '';
let bookingUrl = '';

const go = (path: string) => page.goto(`/o/${slug}${path}`);

/** Choose an option of a SelectField (Radix select) by the field's label. */
async function choose(scope: Locator, label: string, option: string) {
  await scope.getByLabel(label).click();
  await page.getByRole('option', { name: option }).click();
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await signUp(page, owner);
  await signIn(page, owner);
  slug = await createOrganization(page, orgName);
});

test.afterAll(async () => {
  await page.close();
});

test('creates a project with a building and eight units', async () => {
  await go('/projects');
  await page.getByRole('button', { name: 'New project' }).click();
  const projectDialog = page.getByRole('dialog', { name: 'New project' });
  await projectDialog.getByLabel('Project name').fill(`Skyline ${runId}`);
  await projectDialog.getByLabel('Short code').fill('SKY');
  await projectDialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { name: `Skyline ${runId}` })).toBeVisible();

  await page.getByRole('tab', { name: /Buildings/ }).click();
  await page.getByRole('button', { name: 'Add building' }).first().click();
  const buildingDialog = page.getByRole('dialog', { name: 'Add a building' });
  await buildingDialog.getByLabel('Name').fill('Tower A');
  await buildingDialog.getByLabel('Code').fill('A');
  await buildingDialog.getByLabel('Floors above ground').fill('2');
  await buildingDialog.getByRole('button', { name: 'Add building' }).click();
  await expect(page.getByText('Tower A added with 3 floors')).toBeVisible();

  await page.getByRole('button', { name: 'Add units' }).click();
  const unitsDialog = page.getByRole('dialog', { name: 'Add units to Tower A' });
  await unitsDialog.getByLabel('Units per floor').fill('4');
  await unitsDialog.getByLabel('Number prefix').fill('A-');
  await unitsDialog.getByLabel('Base price per unit (₹)').fill('5000000');
  await unitsDialog.getByRole('button', { name: 'Create 8 units' }).click();
  await expect(page.getByText('8 units created')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Units (8)' })).toBeVisible();
});

test('sets up a payment plan', async () => {
  await go('/settings/payment-plans');
  await page.getByRole('button', { name: 'New plan' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New payment plan' });
  await dialog.getByLabel('Name').fill('Standard 10/20/70');
  await dialog.getByRole('button', { name: 'Create plan' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Standard 10/20/70')).toBeVisible();
});

test('captures a lead and converts it into a customer', async () => {
  await go('/crm');
  await page.getByRole('button', { name: 'New lead' }).first().click();
  const leadDialog = page.getByRole('dialog', { name: 'New lead' });
  await leadDialog.getByLabel('Full name').fill(buyer.name);
  await leadDialog.getByLabel('Phone').fill(buyer.phone);
  await leadDialog.getByRole('button', { name: 'Create lead' }).click();
  await page.waitForURL(/\/crm\/leads\/[^/]+$/);
  await expect(page.getByRole('heading', { name: buyer.name })).toBeVisible();

  await page.getByRole('button', { name: 'Convert to customer' }).click();
  const convertDialog = page.getByRole('dialog', { name: 'Convert to customer' });
  await expect(convertDialog.getByLabel('Full name')).toHaveValue(buyer.name);
  await convertDialog.getByRole('button', { name: 'Create customer' }).click();
  await expect(convertDialog).toBeHidden();
  await expect(page.getByRole('link', { name: new RegExp(buyer.name) })).toBeVisible();
});

test('holds a unit for the customer and confirms the booking', async () => {
  await go('/projects');
  await page.getByRole('link', { name: new RegExp(`Skyline ${runId}`) }).click();
  await page.getByRole('button', { name: /^Unit A-101, Available/ }).click();
  await page.getByRole('button', { name: 'Hold for a customer' }).click();

  const holdDialog = page.getByRole('dialog', { name: /^Hold Tower A A-101/ });
  await holdDialog.getByLabel('Search customers for customer').fill('Asha');
  await holdDialog.getByRole('radio', { name: new RegExp(buyer.name) }).check();
  await holdDialog.getByRole('button', { name: 'Put on hold' }).click();
  await page.waitForURL(/\/bookings\/[^/]+$/);
  bookingUrl = new URL(page.url()).pathname;

  await page.getByRole('button', { name: 'Confirm booking' }).click();
  const confirmDialog = page.getByRole('dialog', { name: /^Confirm / });
  await choose(confirmDialog, 'Payment plan', 'Standard 10/20/70');
  await expect(confirmDialog.getByRole('region', { name: 'Price preview' })).toContainText('₹');
  await confirmDialog.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(confirmDialog).toBeHidden();
  await expect(page.getByText('On hold → Confirmed')).toBeVisible();
});

test('raises the booking-amount demand, records the payment and downloads the receipt', async () => {
  await page.goto(bookingUrl);
  await page.getByRole('button', { name: 'Raise demand' }).click();
  const demandDialog = page.getByRole('dialog', { name: 'Raise a demand' });
  await demandDialog.getByRole('checkbox', { name: /Booking amount/ }).check();
  const totalText = await demandDialog.getByRole('status').filter({ hasText: 'Total' }).innerText();
  const amount = totalText.replace(/[^\d.]/g, '');
  expect(Number(amount)).toBeGreaterThan(0);
  await demandDialog.getByRole('button', { name: 'Create and issue' }).click();
  await expect(demandDialog).toBeHidden();
  await expect(page.getByText(/Demand .* issued/)).toBeVisible();

  await page.getByRole('button', { name: 'Record payment' }).click();
  const paymentDialog = page.getByRole('dialog', { name: 'Record payment' });
  await paymentDialog.getByLabel('Amount (₹)').fill(amount);
  await paymentDialog.getByLabel('Reference (UTR / transaction id)').fill(`UTR${runId}`);
  await paymentDialog.getByRole('button', { name: 'Record payment' }).click();
  await expect(paymentDialog).toBeHidden();
  await expect(page.getByText(/Payment recorded · receipt/)).toBeVisible();

  const payments = page.getByRole('region', { name: 'Payments' });
  const receiptButton = payments.getByRole('button', { name: /^Download receipt / });
  const [download] = await Promise.all([page.waitForEvent('download'), receiptButton.click()]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  const path = await download.path();
  const { readFileSync } = await import('node:fs');
  expect(readFileSync(path).subarray(0, 5).toString()).toBe('%PDF-');

  const account = page.getByRole('region', { name: 'Account' });
  await expect(account).toBeVisible();
});

test('another organization cannot open this workspace or its booking', async ({ browser }) => {
  const outsider = newUser('Outsider');
  const other = await browser.newPage();
  try {
    await signUp(other, outsider);
    await signIn(other, outsider);
    const otherSlug = await createOrganization(other, `E2E Rivals ${runId}`);

    await other.goto(`/o/${slug}/dashboard`);
    await expect(other.getByText(orgName)).toHaveCount(0);
    await expect(
      other.getByText(/no access|not a member|cannot open|not found/i).first(),
    ).toBeVisible();

    const bookingId = bookingUrl.split('/').at(-1) ?? '';
    await other.goto(`/o/${otherSlug}/bookings/${bookingId}`);
    await expect(other.getByText('Booking not found')).toBeVisible();
    await expect(other.getByText(buyer.name)).toHaveCount(0);
  } finally {
    await other.close();
  }
});
