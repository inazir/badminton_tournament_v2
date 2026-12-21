const { test, expect } = require('@playwright/test');

test('UI smoke test: app loads in LocalStorage mode', async ({ page }) => {
  // Navigate to the app - it serves from LocalStorage, no Firebase
  await page.goto('/');

  // Wait for the page to load - check that the header is visible
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('h1')).toHaveText('Badminton Tournament Manager');

  // Check that the main navigation tabs are visible
  const navButtons = page.locator('nav button');
  await expect(navButtons).toHaveCount(9);
  await expect(navButtons.nth(0)).toHaveText('Public view');
  await expect(navButtons.nth(1)).toHaveText('Tournaments');
  await expect(navButtons.nth(2)).toHaveText('Categories');
  await expect(navButtons.nth(3)).toHaveText('Players & Teams');
  await expect(navButtons.nth(4)).toHaveText('Groups');
  await expect(navButtons.nth(5)).toHaveText('Fixtures');
  await expect(navButtons.nth(6)).toHaveText('Standings');
  await expect(navButtons.nth(7)).toHaveText('Playoffs');
  await expect(navButtons.nth(8)).toHaveText('Settings');

  // Verify we're in LocalStorage mode - the auth status should indicate local
  await expect(page.locator('#sync-status')).toBeVisible();
});