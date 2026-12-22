import { test, expect } from '@playwright/test';

// Starting point for #419. Only the landing page is covered here; baselines
// for the Patient Dashboard and Booking Modal, and the snapshot-update docs,
// are follow-up work, not done in this pass.
test('landing page visual baseline', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveScreenshot('landing-page.png');
});
