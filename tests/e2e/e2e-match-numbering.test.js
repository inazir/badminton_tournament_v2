const { test, expect } = require("@playwright/test");
let n = 0;
global.window = { crypto: { randomUUID: () => `num-${++n}` } };
const Model = require("../../v2-model.js");
const Storage = require("../../v2-storage.js");

function seed() {
  const tournament = Model.createTournament({ id: "cup", name: "Number Cup", status: "published" });
  const men = Model.createCategory({ id: "men", name: "Men", type: "singles" });
  ["A", "B", "C", "D"].forEach((name, i) => {
    men.participants[`p${i + 1}`] = { id: `p${i + 1}`, name: `Player ${name}`, sortOrder: i };
  });
  men.groups = { g1: { id: "g1", name: "Group A", entrantIds: ["p1", "p2", "p3", "p4"] } };
  men.groupConfig = { groupCount: 1, groupSize: 4, allocationMethod: "manual", approved: true };
  const schedule = Model.generateRoundRobin(men.groups.g1, "single");
  men.fixtures = { type: "round-robin", roundRobinType: "single", groups: { g1: { rounds: 3, byes: schedule.byes } } };
  men.matches = Object.fromEntries(schedule.matches.map((m) => [m.id, m]));
  const kids = Model.createCategory({ id: "kids", name: "Kids", type: "singles" });
  kids.participants = { k1: { id: "k1", name: "Kid A" }, k2: { id: "k2", name: "Kid B" } };
  kids.groups = { g2: { id: "g2", name: "Kids Group", entrantIds: ["k1", "k2"] } };
  kids.groupConfig = { groupCount: 1, groupSize: 2, allocationMethod: "manual", approved: true };
  const kidSchedule = Model.generateRoundRobin(kids.groups.g2, "single");
  kids.fixtures = { type: "round-robin", roundRobinType: "single", groups: { g2: { rounds: 1, byes: [] } } };
  kids.matches = Object.fromEntries(kidSchedule.matches.map((m) => [m.id, m]));
  men.scoring = { ...men.scoring, gamesPerMatch: 1, winningMargin: 1, maxPoints: 21 };
  tournament.categories = { men, kids };
  Model.assignMatchNumbers(tournament);
  // Enter a score on M1.
  const first = Object.values(men.matches).find((m) => m.match_number === 1);
  first.games = [{ s1: "21", s2: "20" }];
  first.status = "completed"; first.resultType = "win"; first.officialScore = true;
  return Storage.validateStore({ tournaments: { cup: tournament } });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((store) => {
    if (localStorage.getItem("badmintonTournamentManagerV2")) return;
    localStorage.setItem("badmintonTournamentManagerV2", JSON.stringify(
      { schemaVersion: 2, savedAt: new Date().toISOString(), data: store }));
    localStorage.setItem("btm-selection", JSON.stringify({ t: "cup", c: "men" }));
  }, seed());
  page.on("dialog", (dialog) => dialog.accept());
});

test("fixtures show permanent M numbers and search works across categories", async ({ page }) => {
  await page.goto("/");
  await page.locator('[data-tab="fixtures"]').click();
  await expect(page.locator("#fixture-list")).toContainText("M1 · Men · Group A · Round 1");
  await expect(page.locator("#fixture-list")).not.toContainText("Match 1:");
  // Kids match is M7 (6 men matches first), searchable from organizer view.
  await page.locator("#organizer-match-search").fill("M7");
  await expect(page.locator("#organizer-match-search-results")).toContainText("M7 · Kids");
  await page.locator("#organizer-match-search").fill("7");
  await expect(page.locator("#organizer-match-search-results")).toContainText("M7 · Kids");
  await page.locator("#organizer-match-search-results button").first().click();
  await expect(page.locator("#fixture-list")).toContainText("M7 · Kids");
});

test("regeneration preserves match number and entered score, survives reload", async ({ page }) => {
  await page.goto("/");
  await page.locator('[data-tab="fixtures"]').click();
  await expect(page.locator("#fixture-list")).toContainText("M1 · Men");
  await page.locator("#fixture-config-form button[type=submit]").click();
  await expect(page.locator("#fixture-list")).toContainText("M1 · Men · Group A · Round 1");
  const stored = await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem("badmintonTournamentManagerV2")).data;
    const matches = Object.values(data.tournaments.cup.categories.men.matches);
    return {
      numbers: matches.map((m) => m.match_number).sort((a, b) => a - b),
      first: matches.find((m) => m.match_number === 1),
      next: data.tournaments.cup.nextMatchNumber
    };
  });
  expect(stored.numbers).toEqual([1, 2, 3, 4, 5, 6]);
  expect(stored.first.games).toEqual([{ s1: "21", s2: "20" }]);
  expect(stored.next).toBe(8);
  await page.reload();
  await page.locator('[data-tab="fixtures"]').click();
  await expect(page.locator("#fixture-list")).toContainText("M1 · Men");
});
