import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const SHOT_DIR = path.resolve(process.cwd(), 'test-results/landing-screenshots');

test('7. Public landing page at / renders under strict CSP, captures dark/light desktop & mobile, and links to /login', async ({
  page,
}) => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const cspErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /content security policy|csp/i.test(msg.text())) {
      cspErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => cspErrors.push(err.message));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByRole('link', { name: /Sign in/i }).first()).toBeVisible();
  await expect(page.getByText(/How It Works/i).first()).toBeVisible();
  await expect(page.getByText(/Measured Results/i).first()).toBeVisible();

  await page.screenshot({ path: path.join(SHOT_DIR, 'landing-desktop-dark.png'), fullPage: false });

  // Switch to light theme
  await page.getByRole('button', { name: /Switch to light theme/i }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOT_DIR, 'landing-desktop-light.png'), fullPage: false });

  // Mobile 390x844 light
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOT_DIR, 'landing-mobile-light.png'), fullPage: false });

  // Mobile 390x844 dark
  await page.getByRole('button', { name: /Switch to dark theme/i }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOT_DIR, 'landing-mobile-dark.png'), fullPage: false });

  expect(cspErrors).toEqual([]);

  // Click Sign in -> navigates to /login
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('link', { name: /Sign in/i }).first().click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Sign in to OpsPilot' })).toBeVisible();
});
