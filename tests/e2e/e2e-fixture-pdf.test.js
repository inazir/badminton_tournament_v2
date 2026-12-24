const assert = require("node:assert/strict");
const { test, expect } = require("@playwright/test");
const { openTab } = require("./helpers.js");

let matchId = 0;
global.window = { crypto: { randomUUID: () => `fixture-${++matchId}` } };
const TournamentModel = require("../../v2-model.js");
const TournamentStorage = require("../../v2-storage.js");

function createCategory(id, name, type, entrants, pointsToWin, gamesPerMatch) {
  const category = TournamentModel.createCategory({ id, name, type });
  const entrantMap = Object.fromEntries(entrants.map((entrant) => [entrant.id, entrant]));
  if (type === "doubles") category.teams = entrantMap;
  else category.participants = entrantMap;
  const group = {
    id: `${id}-group`,
    name: `${name} Group A`,
    entrantIds: entrants.map((entrant) => entrant.id)
  };
  category.groups = { [group.id]: group };
  category.groupConfig = {
    groupCount: 1,
    groupSize: entrants.length,
    allocationMethod: "manual",
    approved: true,
    roundRobinType: "single"
  };
  const schedule = TournamentModel.generateRoundRobin(group);
  category.fixtures = {
    type: "round-robin",
    roundRobinType: "single",
    groups: {
      [group.id]: {
        rounds: schedule.matches.length
          ? Math.max(...schedule.matches.map((match) => match.round))
          : schedule.byes.length,
        byes: schedule.byes
      }
    }
  };
  category.matches = Object.fromEntries(schedule.matches.map((match) => [match.id, match]));
  category.scoring.gamePointsToWin = pointsToWin;
  category.scoring.gamesPerMatch = gamesPerMatch;
  return category;
}

const tournament = TournamentModel.createTournament({
  id: "pdf-tournament",
  name: "Fixture PDF Test",
  status: "published"
});
const singles = createCategory("singles", "Women's Singles", "singles", [
  TournamentModel.createParticipant({ id: "player-1", name: "Alice" }),
  TournamentModel.createParticipant({ id: "player-2", name: "Bob" })
], 15, 1);
const doublesPlayers = [
  TournamentModel.createParticipant({ id: "player-3", name: "Nia" }),
  TournamentModel.createParticipant({ id: "player-4", name: "Zoe" }),
  TournamentModel.createParticipant({ id: "player-5", name: "Amy" }),
  TournamentModel.createParticipant({ id: "player-6", name: "Bea" })
];
const doubles = createCategory("doubles", "Mixed Doubles", "doubles", [
  TournamentModel.createTeam({ id: "team-1", name: "Nia & Zoe", playerIds: ["player-3", "player-4"] }),
  TournamentModel.createTeam({ id: "team-2", name: "Amy & Bea", playerIds: ["player-5", "player-6"] })
], 21, 3);
doubles.participants = Object.fromEntries(doublesPlayers.map((player) => [player.id, player]));
tournament.categories = { singles, doubles };
const store = TournamentStorage.validateStore({ tournaments: { [tournament.id]: tournament } });

test("category and tournament PDF actions open printable fixture documents", async ({ page }) => {
  await page.addInitScript((data) => {
    localStorage.setItem("badmintonTournamentManagerV2", JSON.stringify({
      schemaVersion: 2,
      savedAt: new Date().toISOString(),
      data
    }));
  }, store);
  await page.goto("/");

  const tournamentPdfPromise = page.waitForEvent("popup");
  await page.locator('#tournament-list [data-action="export-fixtures-pdf"]').click();
  const tournamentPdf = await tournamentPdfPromise;
  await expect(tournamentPdf.locator("h2")).toHaveCount(2);
  await expect(tournamentPdf.locator("body")).toContainText("Alice");
  await expect(tournamentPdf.locator("body")).toContainText("Nia & Zoe");
  assert.equal(await tournamentPdf.title(), "Fixture PDF Test - fixtures");
  await tournamentPdf.emulateMedia({ media: "print" });
  assert.equal(
    await tournamentPdf.locator('[data-category-id="doubles"]').evaluate((element) => getComputedStyle(element).breakBefore),
    "page"
  );
  const completePdf = await tournamentPdf.pdf({ format: "A4", landscape: true });
  assert.equal(completePdf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(completePdf.length > 1000);

  await page.locator('#tournament-list [data-action="select"]').click();
  await openTab(page, "categories");
  const categoryPdfPromise = page.waitForEvent("popup");
  await page.locator('#category-list [data-category-id="singles"][data-category-action="export-fixtures-pdf"]').click();
  const categoryPdf = await categoryPdfPromise;
  await expect(categoryPdf.locator("h2")).toHaveCount(1);
  await expect(categoryPdf.locator("body")).toContainText("Alice");
  await expect(categoryPdf.locator("body")).not.toContainText("Mixed Doubles");
  assert.equal(await categoryPdf.title(), "Fixture PDF Test - Women's Singles - fixtures");
  await categoryPdf.emulateMedia({ media: "print" });
  assert.equal(await categoryPdf.locator(".toolbar").evaluate((element) => getComputedStyle(element).display), "none");
  assert.equal(await categoryPdf.locator(".fixture-row").first().evaluate((element) => getComputedStyle(element).breakInside), "avoid");
  const singleGamePdf = await categoryPdf.pdf({ format: "A4", landscape: true });
  assert.equal(singleGamePdf.subarray(0, 5).toString(), "%PDF-");
});
