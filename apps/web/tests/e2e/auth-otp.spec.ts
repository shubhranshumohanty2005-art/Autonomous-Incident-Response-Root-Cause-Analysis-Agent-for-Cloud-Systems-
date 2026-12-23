import { test, expect } from '@playwright/test';

test('1. Login & 6-box Email OTP mock flow verifies and redirects to Overview', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in to OpsPilot' })).toBeVisible();

  await page.getByRole('button', { name: '[MOCK] Continue to 6-digit Email OTP' }).click();
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();

  // Fill all 6 OTP boxes with the documented mock code (123456)
  const digits = ['1', '2', '3', '4', '5', '6'];
  for (let i = 0; i < digits.length; i++) {
    await page.getByLabel(`Digit ${i + 1}`).fill(digits[i]!);
  }

  await page.getByText('Trust this device for 7 days').click();
  await page.getByRole('button', { name: /Verify & Continue/i }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { name: /Overview|Control Room/i })).toBeVisible();
});
