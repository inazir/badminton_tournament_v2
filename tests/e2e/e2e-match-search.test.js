const { test, expect } = require("@playwright/test");
const data = { name: "Search Cup", categories: [
  { name: "Men", champion: "", groups: [{ name: "Group A", standings: [{ rank: 1, name: "Anik + Rahim", played: 1, wins: 1, draws: 0, losses: 0, matchPoints: 2, pointsFor: 21, pointsAgainst: 10, pointDifference: 11 }] }],
    matches: [
      { match_number: 37, match_code: "M37", first: "Anik + Rahim", second: "Karim + Jamal", court: "Court 2", time: "15:30", status: "scheduled", group: "Group A", stageLabel: "Group", games: [] },
      { match_number: 38, match_code: "M38", first: "Sakib + Tanvir", second: "Anik + Rahim", court: "Court 1", time: "15:00", status: "completed", group: "Group A", stageLabel: "Group", games: [{ first: 21, second: 10 }] },
    ] },
  { name: "Kids", groups: [], matches: [
      { match_number: 39, match_code: "M39", first: "Nuraz", second: "Arif", court: "Court 2", time: "16:00", status: "in-progress", group: "Group B", stageLabel: "Final", games: [] } ] },
]};
test.beforeEach(async ({ page }) => {
  await page.route("**/rest/v1/published_tournaments**", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify([{ data, updated_at: new Date().toISOString() }]) }));
});
test("public search, filters, sort, url state, clear", async ({ page }) => {
  await page.goto("/public.html?t=test&q=37");
  await expect(page.locator("#public-count")).toHaveText("1 of 3 matches");
  await expect(page.locator("#public-results")).toContainText("M37");
  await page.fill("#public-search", "rahim");
  await expect(page.locator("#public-count")).toHaveText("2 of 3 matches");
  await page.locator('[data-f="court"]').selectOption("Court 1");
  await expect(page.locator("#public-count")).toHaveText("1 of 3 matches");
  await expect(page).toHaveURL(/court=Court\+1/);
  await page.click("#public-clear");
  await expect(page.locator("#public-count")).toHaveText("3 of 3 matches");
  // default time ascending: M38 15:00 first
  await expect(page.locator("#public-results .pm").first()).toContainText("M38");
  await page.locator("[data-sort]").selectOption("number-desc");
  await expect(page.locator("#public-results .pm").first()).toContainText("M39");
  await page.fill("#public-search", "zzzz");
  await expect(page.locator("#public-results")).toContainText("No matches found");
  await expect(page.locator("#content")).toContainText("Group A standings");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("global search bar visible on Setup, opens overlay, close returns", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#global-search-open")).toBeVisible();
  await page.click("#global-search-open");
  await expect(page.locator("#global-search")).toBeVisible();
  await expect(page.locator("#global-match-search")).toBeFocused();
  await page.fill("#global-match-search", "M37");
  await expect(page.locator("#global-match-results")).toContainText(/matches|No matches/);
  await page.keyboard.press("Escape");
  await expect(page.locator("#global-search")).toBeHidden();
  await expect(page.locator("#tournaments")).toHaveClass(/active/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
