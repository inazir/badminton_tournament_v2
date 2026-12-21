const { test, expect } = require("@playwright/test");
let n = 0;
global.window = { crypto: { randomUUID: () => `stage-${++n}` } };
const Model = require("../../v2-model.js");
const Storage = require("../../v2-storage.js");

function seed() {
  const t = Model.createTournament({ id: "stage-t", name: "Stage Scoring Test", status: "draft" });
  const c = Model.createCategory({ id: "stage-c", name: "Singles", type: "singles" });
  c.participants = Object.fromEntries(["a", "b", "c2", "d"].map((id) =>
    [id, Model.createParticipant({ id, name: id.toUpperCase() })]));
  c.groups = { g1: { id: "g1", name: "Group A", entrantIds: ["a", "b", "c2", "d"] } };
  c.groupConfig = { groupCount: 1, groupSize: 4, allocationMethod: "manual", approved: true, roundRobinType: "single" };
  c.scoring = { ...c.scoring, gamesPerMatch: 1, winningMargin: 1, maxPoints: 21,
    stageFormats: {
      group: { gamesPerMatch: 1, gamePointsToWin: 21, winningMargin: 1, maxPoints: 21 },
      semifinal: { gamesPerMatch: 1, gamePointsToWin: 21, winningMargin: 2, maxPoints: 30 },
      final: { gamesPerMatch: 3, gamePointsToWin: 15, winningMargin: 2, maxPoints: 30 },
      thirdPlace: { gamesPerMatch: 1, gamePointsToWin: 15, winningMargin: 2, maxPoints: 30 }
    } };
  c.matches = { m1: { id: "m1", groupId: "g1", leg: 1, round: 1, t1: "a", t2: "b",
    status: "scheduled", resultType: "no-result", officialScore: false, games: [], time: "", court: "" } };
  c.fixtures = { type: "round-robin", roundRobinType: "single",
    groups: { g1: { rounds: 1, byes: [] } } };
  c.playoffs = Model.generatePlayoffBracket(["a", "b", "c2", "d"], "semifinal-third-place", c.scoring);
  t.categories = { [c.id]: c };
  return Storage.validateStore({ tournaments: { [t.id]: t } });
}

test("stage-specific scoring: group 21-20 ends, semifinal 21-20 continues, final best of 3", async ({ page }) => {
  await page.addInitScript((data) => {
    localStorage.setItem("badmintonTournamentManagerV2", JSON.stringify(
      { schemaVersion: 2, savedAt: new Date().toISOString(), data }));
  }, seed());
  page.on("dialog", (d) => d.accept());
  await page.goto("/");
  await page.locator('#tournament-list [data-action="select"]').click();
  await page.locator('nav button[data-tab="categories"]').click();
  await page.locator('button[data-category-action="select"]').click();

  // Standings shows only standings; configuration lives in Settings
  await page.locator('nav button[data-tab="standings"]').click();
  await expect(page.locator("#standings #scoring-form")).toHaveCount(0);
  await expect(page.locator("#standings #playoff-config-form")).toHaveCount(0);
  await page.locator('nav button[data-tab="settings"]').click();
  await expect(page.locator("#settings #scoring-form")).toBeVisible();
  await expect(page.locator("#settings #playoff-config-form")).toBeVisible();
  await expect(page.locator("#settings-context")).toContainText("Singles");
  await expect(page.locator("#stage-group-margin")).toHaveValue("1");
  await expect(page.locator("#stage-semifinal-margin")).toHaveValue("2");
  await expect(page.locator("#stage-final-games")).toHaveValue("3");
  await expect(page.locator("#stage-final-target")).toHaveValue("15");

  // Semifinal 21-20 is still in progress; final shows best-of-3 rules
  await page.locator('nav button[data-tab="playoffs"]').click();
  const sf = page.locator('.match-editor[data-playoff-match-id="SF1"]');
  await expect(sf.locator(".stage-rules")).toContainText("Semifinal rules: 1 game · 21 points · margin 2 · max 30");
  await sf.locator('[data-game-index="0"][data-game-side="1"]').fill("21");
  await sf.locator('[data-game-index="0"][data-game-side="2"]').fill("20");
  await sf.locator('button[data-playoff-action="save"]').click();
  await expect(page.locator('.match-editor[data-playoff-match-id="SF1"] .match-summary'))
    .toContainText("Match in progress");
  await sf.locator('[data-game-index="0"][data-game-side="1"]').fill("22");
  await sf.locator('button[data-playoff-action="save"]').click();
  const sf2 = page.locator('.match-editor[data-playoff-match-id="SF2"]');
  await sf2.locator('[data-game-index="0"][data-game-side="1"]').fill("21");
  await sf2.locator('[data-game-index="0"][data-game-side="2"]').fill("19");
  await sf2.locator('button[data-playoff-action="save"]').click();
  const fin = page.locator('.match-editor[data-playoff-match-id="FINAL"]');
  await expect(fin.locator(".stage-rules")).toContainText("Final rules: Best of 3 · 15 points · margin 2 · max 30");

  // Group match finishes at 21-20
  await page.locator('nav button[data-tab="fixtures"]').click();
  const groupRow = page.locator('.match-editor[data-match-id="m1"]');
  await expect(groupRow.locator(".stage-rules")).toContainText("Group Stage rules: 1 game · 21 points · margin 1 · max 21");
  await groupRow.locator('[data-game-index="0"][data-game-side="1"]').fill("21");
  await groupRow.locator('[data-game-index="0"][data-game-side="2"]').fill("21");
  await groupRow.locator('button[data-match-action="save"]').click();
  await expect(groupRow.locator(".match-error")).toContainText(/impossible|tied/);
  await groupRow.locator('[data-game-index="0"][data-game-side="2"]').fill("20");
  await groupRow.locator('button[data-match-action="save"]').click();
  await expect(page.locator('.match-editor[data-match-id="m1"] .match-summary')).toContainText("Match winner: A");
});
