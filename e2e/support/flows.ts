import { expect, type Page } from '@playwright/test';
import { linkFromEmail } from './mail.js';

/** A short id that makes every run's users and organizations unique. */
export const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

export interface TestUser {
  name: string;
  email: string;
  password: string;
}

let userCount = 0;

/** A unique user (the password is a throw-away test value); never reused within a run. */
export function newUser(label: string): TestUser {
  userCount += 1;
  return {
    name: `${label} ${runId}`,
    email: `e2e.${label.toLowerCase().replace(/\s+/g, '.')}.${runId}.${userCount}@example.com`,
    password: `E2e-${runId}-${label.length}-passphrase`,
  };
}

/** Register → open the verification email → verify. Leaves the browser signed out. */
export async function signUp(page: Page, user: TestUser): Promise<void> {
  await page.goto('/register');
  await page.getByLabel('Full name').fill(user.name);
  await page.getByLabel('Work email').fill(user.email);
  await page.getByLabel('Password').fill(user.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('We sent you a link')).toBeVisible();

  const link = await linkFromEmail(user.email, /verify/i, '/verify-email');
  await page.goto(link.pathname + link.search);
  await page.getByRole('button', { name: 'Verify my email' }).click();
  await expect(page.getByText('Your email address is confirmed.')).toBeVisible();
}

export async function signIn(page: Page, user: TestUser): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password').fill(user.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

/** From the workspace picker: create an organization and land on its dashboard. */
export async function createOrganization(page: Page, name: string): Promise<string> {
  await page.goto('/select-organization');
  await page.getByRole('button', { name: 'Create organization' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create organization' });
  await dialog.getByLabel('Company name').fill(name);
  await dialog.getByLabel('Workspace address').click();
  await dialog.getByRole('button', { name: 'Create organization' }).click();
  await page.waitForURL(/\/o\/[^/]+\/dashboard/);
  const slug = /\/o\/([^/]+)\//.exec(page.url())?.[1];
  if (!slug) throw new Error(`No workspace slug in ${page.url()}`);
  return slug;
}
