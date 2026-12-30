import { expect, test } from '@playwright/test';
import { createOrganization, newUser, runId, signIn, signUp } from '../support/flows.js';

test('a new user signs up, verifies the email, signs in and creates an organization', async ({
  page,
}) => {
  const owner = newUser('Owner');
  await signUp(page, owner);
  await signIn(page, owner);
  await expect(page).toHaveURL(/\/select-organization/);

  const slug = await createOrganization(page, `E2E Builders ${runId}`);
  await expect(page.getByRole('heading', { name: /Welcome/ })).toBeVisible();
  expect(slug).toContain('e2e-builders');
});
