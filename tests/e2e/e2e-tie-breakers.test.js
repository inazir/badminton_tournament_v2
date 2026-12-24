const { test, expect } = require("@playwright/test");
const { openTab } = require("./helpers");
let n = 0;
global.window = { crypto: { randomUUID: () => `tie-${++n}` } };
const Model = require("../../v2-model.js");
const Storage = require("../../v2-storage.js");

function seed() {
  const winter = Model.createTournament({ id: "winter", name: "Winter Cup", status: "published" });
  const mens = Model.createCategory({ id: "mens", name: "Men's Singles", type: "singles" });
  mens.scoring = { ...mens.scoring, gamesPerMatch: 1 };
  delete mens.scoring.tieBreakerSource; // older save: missing means tournament default
  mens.participants = {
    a: { id: "a", name: "A" }, b: { id: "b", name: "B" }, c: { id: "c", name: "C" }
  };
  mens.groups = { g: { id: "g", name: "Group", entrantIds: ["a", "b", "c"] } };
  mens.matches = {
    ab: { id: "ab", groupId: "g", leg: 1, round: 1, t1: "a", t2: "b", games: [{ s1: "21", s2: "19" }], time: "", court: "" },
    bc: { id: "bc", groupId: "g", leg: 1, round: 1, t1: "b", t2: "c", games: [{ s1: "21", s2: "19" }], time: "", court: "" },
    ca: { id: "ca", groupId: "g", leg: 1, round: 1, t1: "c", t2: "a", games: [{ s1: "25", s2: "23" }], time: "", court: "" }
  };
  mens.playoffs = Model.generatePlayoffBracket(["a", "c"], "single-elimination", mens.scoring);
  const womens = Model.createCategory({ id: "womens", name: "Women's Singles", type: "singles" });
  womens.scoring = {
    ...womens.scoring,
    tieBreakers: ["matchPoints", "matchWins", "headToHead", "pointsScored", "pointDifference"],
    tieBreakerSource: "category"
  };
  const legacy = Model.createCategory({ id: "legacy", name: "Legacy", type: "singles" });
  legacy.scoring = {
    gamePointsToWin: 21, gamesPerMatch: 1, winningMargin: 2, maxPoints: 30,
    winPoints: 2, drawPoints: 0, lossPoints: 0,
    tieBreakers: Model.legacyTieBreakers()
  };
  winter.categories = { mens, womens, legacy };
  return Storage.validateStore({ tournaments: { winter } });
}

async function persisted(page) {
  return page.evaluate(() =>
    JSON.parse(localStorage.getItem("badmintonTournamentManagerV2")).data.tournaments.winter);
}

test("tournament tie-breaker default: swap, affected confirm, inheritance, playoff clearing", async ({ page }) => {
  await page.addInitScript((store) => {
    if (localStorage.getItem("badmintonTournamentManagerV2")) return;
    localStorage.setItem("badmintonTournamentManagerV2", JSON.stringify(
      { schemaVersion: 2, savedAt: new Date().toISOString(), data: store }));
    localStorage.setItem("btm-selection", JSON.stringify({ t: "winter", c: "mens" }));
  }, seed());
  const dialogs = [];
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.accept();
  });
  await page.goto("/");
  await openTab(page, "settings");

  // Default order, match points fixed, category follows the tournament.
  await expect(page.locator("#tournament-tie-breaker-1")).toHaveValue("matchPoints");
  await expect(page.locator("#tournament-tie-breaker-1")).toBeDisabled();
  await expect(page.locator("#tournament-tie-breaker-2")).toHaveValue("pointDifference");
  await expect(page.locator("#use-tournament-tie-breakers")).toBeChecked();
  await expect(page.locator("#tie-breaker-2")).toBeDisabled();
  await expect(page.locator("#tournament-tie-breaker-context"))
    .toContainText("Men's Singles");

  // Choosing a used criterion swaps priorities instead of duplicating.
  await page.locator("#tournament-tie-breaker-2").selectOption("matchWins");
  await expect(page.locator("#tournament-tie-breaker-5")).toHaveValue("pointDifference");
  await page.locator("#tournament-tie-breaker-form button[type=submit]").click();
  expect(dialogs.at(-1)).toContain("Affected categories: Men's Singles.");
  expect(dialogs.at(-1)).not.toContain("Women's Singles");
  expect(dialogs.at(-1)).not.toContain("Legacy");
  let tournament = await persisted(page);
  expect(tournament.tieBreakers).toEqual(
    ["matchPoints", "matchWins", "headToHead", "pointsScored", "pointDifference"]);
  expect(tournament.categories.mens.scoring.tieBreakers).toEqual(tournament.tieBreakers);
  expect("tieBreakerSource" in tournament.categories.mens.scoring).toBe(false);
  expect(tournament.categories.womens.scoring.tieBreakers).toEqual(
    ["matchPoints", "matchWins", "headToHead", "pointsScored", "pointDifference"]);
  expect(tournament.categories.womens.scoring.tieBreakerSource).toBe("category");
  // Standings did not move, so the bracket survives.
  expect(Object.keys(tournament.categories.mens.playoffs.matches).length).toBeGreaterThan(0);

  // Points-scored first separates C/A by head-to-head: standings and
  // qualifiers change, so saving clears the bracket after confirming.
  await page.locator("#tournament-tie-breaker-2").selectOption("pointsScored");
  await expect(page.locator("#tournament-tie-breaker-4")).toHaveValue("matchWins");
  await page.locator("#tournament-tie-breaker-form button[type=submit]").click();
  expect(dialogs.at(-1)).toContain("Affected categories: Men's Singles.");
  expect(dialogs.at(-1)).toContain("playoff brackets and results will be cleared");
  tournament = await persisted(page);
  expect(tournament.categories.mens.playoffs).toEqual({});

  // Category can take its own order, then return to the tournament default.
  await page.uncheck("#use-tournament-tie-breakers");
  await expect(page.locator("#tie-breaker-2")).toBeEnabled();
  await page.locator("#tie-breaker-2").selectOption("pointDifference");
  await expect(page.locator("#tie-breaker-5")).toHaveValue("pointsScored");
  await page.locator("#scoring-form button[type=submit]").click();
  tournament = await persisted(page);
  expect(tournament.categories.mens.scoring.tieBreakerSource).toBe("category");
  expect(tournament.categories.mens.scoring.tieBreakers).toEqual(
    ["matchPoints", "pointDifference", "headToHead", "matchWins", "pointsScored"]);

  await page.check("#use-tournament-tie-breakers");
  await expect(page.locator("#tie-breaker-2")).toBeDisabled();
  await expect(page.locator("#tie-breaker-2")).toHaveValue("pointsScored");
  await page.locator("#scoring-form button[type=submit]").click();
  tournament = await persisted(page);
  expect(tournament.categories.mens.scoring.tieBreakerSource).toBe("tournament");
  expect(tournament.categories.mens.scoring.tieBreakers).toEqual(tournament.tieBreakers);
});
