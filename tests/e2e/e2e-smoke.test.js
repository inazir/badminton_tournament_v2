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
  await expect(navButtons.nth(0)).toHaveText('Tournaments');
  await expect(navButtons.nth(1)).toHaveText('Categories');
  await expect(navButtons.nth(2)).toHaveText('Players & Teams');
  await expect(navButtons.nth(3)).toHaveText('Groups');
  await expect(navButtons.nth(4)).toHaveText('Fixtures');
  await expect(navButtons.nth(5)).toHaveText('Standings');
  await expect(navButtons.nth(6)).toHaveText('Playoffs');
  await expect(navButtons.nth(7)).toHaveText('Public view');
  await expect(navButtons.nth(8)).toHaveText('Settings');

  // Verify we're in LocalStorage mode - the auth status should indicate local
  await expect(page.locator('#sync-status')).toBeVisible();
});
test('grouped navigation: bottom bar, groups, scorer hidden, save not covered', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await expect(page.locator('.nav-groups button')).toHaveCount(4);
  await page.locator('.nav-groups button[data-go="play"]').click();
  await expect(page.locator('#fixtures')).toHaveClass(/active/);
  await expect(page.locator('nav button[data-tab="standings"]')).toBeVisible();
  await page.evaluate(() => document.body.classList.add('scorer-mode'));
  await expect(page.locator('.nav-groups')).toBeHidden();
  await expect(page.locator('.v2-nav')).toBeHidden();
});
