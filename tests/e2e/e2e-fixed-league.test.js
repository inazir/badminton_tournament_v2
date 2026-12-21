const { test, expect } = require("@playwright/test");

async function saveMatch(page, index, { status, resultType, official, scores }) {
  const editor = page.locator(".match-editor").nth(index);
  await editor.locator('[data-field="status"]').selectOption(status);
  await editor.locator('[data-field="result-type"]').selectOption(resultType);
  const officialInput = editor.locator('[data-field="official-score"]');
  if (official) await officialInput.check();
  else await officialInput.uncheck();
  if (scores) {
    await editor.locator('[data-game-index="0"][data-game-side="1"]').fill(String(scores[0]));
    await editor.locator('[data-game-index="0"][data-game-side="2"]').fill(String(scores[1]));
  }
  await editor.locator('button[data-match-action="save"]').click();
}

test("Fixed-Match League adjustment, statuses, standings and playoffs", async ({ page }) => {
  await page.goto("/");
  await page.click('nav button[data-tab="tournaments"]');
  await page.click("#new-tournament");
  await page.fill("#tournament-name", "Fixed League Open");
  await page.click("#save-tournament");
  await expect(page.locator("#tournament-list")).toContainText("Fixed League Open");

  await page.click('nav button[data-tab="categories"]');
  await page.click("#new-category");
  await page.fill("#category-name", "Singles Fixed");
  await page.selectOption("#category-type", "singles");
  await page.selectOption("#category-format", "single-league-fixed-matches");
  await page.fill("#category-matches-per-entrant", "3");
  await page.click("#save-category");
  await expect(page.locator("#category-list")).toContainText("Single League – Fixed Matches");
  await page.click('button[data-category-action="select"]');
  await page.click('nav button[data-tab="participants"]');

  for (const name of ["Player 1", "Player 2", "Player 3", "Player 4", "Player 5"]) {
    await page.click("#add-player");
    await page.fill("#player-name", name);
    await page.click('form#player-form button[type="submit"]');
    await expect(page.locator("#player-list")).toContainText(name);
  }

  await page.click('nav button[data-tab="groups"]');
  await expect(page.locator("#group-list")).toContainText("one overall league table");
  await expect(page.locator("#group-config-form")).toBeHidden();

  await page.click('nav button[data-tab="fixtures"]');
  await expect(page.locator("#fixed-feasibility")).toContainText("cannot give everyone the same count");
  await page.selectOption("#fixed-adjustment-mode", "one-fewer");
  await page.selectOption("#fixed-adjustment-entrant", { label: "Player 5" });
  await page.click('#fixture-config-form button[type="submit"]');
  await expect(page.locator("#fixture-error")).toContainText("tick the confirmation");
  await page.check("#fixed-adjustment-confirmed");
  await page.click('#fixture-config-form button[type="submit"]');

  await expect(page.locator(".match-editor")).toHaveCount(7);
  await expect(page.locator("#fixture-list")).toContainText("Player 5: 2 matches");
  await expect(page.locator("#fixture-list")).toContainText("Adjustment confirmed: Player 5");

  // Administrative draw: one point each, no rally score.
  await saveMatch(page, 0, {
    status: "completed", resultType: "draw", official: false
  });
  await expect(page.locator(".match-editor").nth(0)).toContainText("Administrative draw");

  // Suspended partial score is retained but unresolved.
  await saveMatch(page, 1, {
    status: "suspended", resultType: "no-result", official: false, scores: [20, 0]
  });
  await expect(page.locator(".match-editor").nth(1)).toContainText("Suspended");

  // Cancelled match can be explicitly rescheduled.
  await saveMatch(page, 2, {
    status: "cancelled", resultType: "no-result", official: false
  });
  await expect(page.locator(".match-editor").nth(2)).toContainText("Cancelled");
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator(".match-editor").nth(2)
    .locator('button[data-match-action="reschedule"]').click();
  await expect(page.locator(".match-editor").nth(2)
    .locator('[data-field="status"]')).toHaveValue("scheduled");

  // Complete every remaining fixture with a decided one-game score. The
  // category defaults to best-of-three, so use two games via direct fills.
  for (let index = 1; index < 7; index += 1) {
    const editor = page.locator(".match-editor").nth(index);
    await editor.locator('[data-field="status"]').selectOption("in-progress");
    await editor.locator('[data-field="result-type"]').selectOption("no-result");
    await editor.locator('[data-field="official-score"]').uncheck();
    await editor.locator('[data-game-index="0"][data-game-side="1"]').fill("21");
    await editor.locator('[data-game-index="0"][data-game-side="2"]').fill("10");
    await editor.locator('button[data-match-action="save"]').click();
    const updatedEditor = page.locator(".match-editor").nth(index);
    await updatedEditor.locator('[data-field="status"]').selectOption("completed");
    await updatedEditor.locator('[data-field="result-type"]').selectOption("win");
    await updatedEditor.locator('[data-field="official-score"]').check();
    await editor.locator('[data-game-index="1"][data-game-side="1"]').fill("21");
    await editor.locator('[data-game-index="1"][data-game-side="2"]').fill("12");
    await editor.locator('button[data-match-action="save"]').click();
    await expect(page.locator(".match-editor").nth(index)).toContainText("Match winner");
  }

  await page.click('nav button[data-tab="standings"]');
  await expect(page.locator("#standings-list")).toContainText("League standings");
  await expect(page.locator("#standings #scoring-form")).toHaveCount(0);

  await page.click('nav button[data-tab="settings"]');
  await expect(page.locator("#scoring-policy-note")).toContainText("win 2, draw 1, loss 0");
  await expect(page.locator("#qualifying-positions-label"))
    .toHaveText("Total qualifiers from league standings");
  await page.fill("#qualifying-positions", "4");
  await page.selectOption("#playoff-format", "semifinal");
  await page.click('nav button[data-tab="playoffs"]');
  await page.click('button[form="playoff-config-form"]');
  await expect(page.locator("#playoff-list")).toContainText("Semifinals");
  await expect(page.locator("#playoff-error")).toHaveText("");
});
