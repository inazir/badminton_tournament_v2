const { test, expect } = require("@playwright/test");
const model = require("../../v2-model.js");
const storage = require("../../v2-storage.js");

async function createTournament(page, name) {
  await page.goto("/");
  await page.click('nav button[data-tab="tournaments"]');
  await page.click("#new-tournament");
  await page.fill("#tournament-name", name);
  await page.click("#save-tournament");
  await expect(page.locator("#tournament-list")).toContainText(name);
}

async function createCategory(page, name, type) {
  await page.click('nav button[data-tab="categories"]');
  await page.click("#new-category");
  await page.fill("#category-name", name);
  await page.selectOption("#category-type", type);
  await page.click("#save-category");
  await expect(page.locator("#category-list")).toContainText(name);
  await page.click('button[data-category-action="select"]');
  await page.click('nav button[data-tab="participants"]');
}

async function addPlayer(page, name) {
  await page.click("#add-player");
  await page.fill("#player-name", name);
  await page.click('form#player-form button[type="submit"]');
  await expect(page.locator("#player-list")).toContainText(name);
}

async function addTeam(page, name, player1, player2) {
  await page.click("#add-team");
  await page.fill("#team-name", name);
  await page.selectOption("#team-player-1", { label: player1 });
  await page.selectOption("#team-player-2", { label: player2 });
  await page.click('form#team-form button[type="submit"]');
  await expect(page.locator("#team-list")).toContainText(name);
}

function validStore() {
  const tournament = model.createTournament({ id: "recovery-open", name: "Recovery Open" });
  return { tournaments: { [tournament.id]: tournament } };
}

test("Kids Doubles player form does not add individual players to doubles groups", async ({ page }) => {
  await createTournament(page, "Kids Tournament");
  await createCategory(page, "Kids Doubles", "doubles");

  for (const name of ["Kid 1", "Kid 2", "Kid 3", "Kid 4"]) {
    await addPlayer(page, name);
  }
  await addTeam(page, "Kids Team A", "Kid 1", "Kid 2");
  await addTeam(page, "Kids Team B", "Kid 3", "Kid 4");

  await page.click('nav button[data-tab="groups"]');
  await page.fill("#group-count", "1");
  await page.fill("#group-size", "2");
  await page.selectOption("#group-allocation-method", "automatic");
  await page.click('#group-config-form button[type="submit"]');
  await expect(page.locator("#group-list")).toContainText("2 / 2 entrants");

  await page.click('nav button[data-tab="participants"]');
  await addPlayer(page, "Kid 5");

  const stored = await page.evaluate(() => {
    const envelope = JSON.parse(localStorage.getItem("badmintonTournamentManagerV2"));
    const tournament = Object.values(envelope.data.tournaments)[0];
    const category = Object.values(tournament.categories)[0];
    return {
      participantNames: Object.values(category.participants).map((player) => player.name),
      teamIds: Object.keys(category.teams),
      groupEntrantIds: Object.values(category.groups).flatMap((group) => group.entrantIds)
    };
  });

  expect(stored.participantNames).toContain("Kid 5");
  expect(stored.groupEntrantIds.sort()).toEqual(stored.teamIds.sort());
  await page.click('nav button[data-tab="groups"]');
  await expect(page.locator("#group-list")).toContainText("2 / 2 entrants");
  await expect(page.locator("#group-list")).not.toContainText("Kid 5");
});

test("malicious tournament and player names render as text, not HTML", async ({ page }) => {
  const tournamentName = 'Cup"><img src=x onerror="window.__xss=1">';
  const playerName = 'Player"><script>window.__xss=1</script>';

  await createTournament(page, tournamentName);
  await createCategory(page, "Singles", "singles");
  await addPlayer(page, playerName);

  await expect(page.locator("#player-list")).toContainText(playerName);
  await expect(page.locator("#tournament-list img, #player-list script")).toHaveCount(0);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
});

test("corrupt local data can be exported and recovered from a validated backup", async ({ page }) => {
  const corruptRaw = '{"schemaVersion":2,"data":';
  await page.addInitScript((raw) => {
    localStorage.setItem("badmintonTournamentManagerV2", raw);
  }, corruptRaw);
  await page.goto("/");

  await expect(page.locator("#sync-status")).toContainText("preserved for recovery");
  await expect(page.locator("#export-backup")).toHaveText("Export preserved recovery data");

  const downloadPromise = page.waitForEvent("download");
  await page.click("#export-backup");
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("badminton-tournament-manager-recovery-data.txt");

  await page.setInputFiles("#import-backup-file", {
    name: "recovery-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(storage.exportBackup(validStore()))
  });
  page.once("dialog", (dialog) => dialog.accept());
  await page.click("#import-backup");

  await expect(page.locator("#tournament-list")).toContainText("Recovery Open");
  const recoveryRaw = await page.evaluate(() => {
    const preserved = JSON.parse(localStorage.getItem("badmintonTournamentManagerV2:recovery"));
    return preserved.raw;
  });
  expect(recoveryRaw).toBe(corruptRaw);
});

test("legacy match time range remains visible and is preserved when saving a score", async ({ page }) => {
  const tournament = model.createTournament({ id: "time-open", name: "Time Open" });
  const category = model.createCategory({ id: "singles", name: "Singles", type: "singles" });
  category.participants = {
    a: { id: "a", name: "Player A" },
    b: { id: "b", name: "Player B" }
  };
  category.groups = {
    "group-a": { id: "group-a", name: "Group A", entrantIds: ["a", "b"] }
  };
  category.groupConfig = {
    groupCount: 1,
    groupSize: 2,
    allocationMethod: "manual",
    roundRobinType: "single",
    approved: true
  };
  category.fixtures = {
    type: "round-robin",
    roundRobinType: "single",
    groups: { "group-a": { rounds: 1, byes: [] } }
  };
  category.scoring = { ...category.scoring, gamesPerMatch: 1 };
  category.matches = {
    "match-a": {
      id: "match-a",
      groupId: "group-a",
      leg: 1,
      round: 1,
      t1: "a",
      t2: "b",
      time: "10:00-10:20",
      court: "",
      courtId: "",
      games: []
    }
  };
  tournament.categories[category.id] = category;
  const raw = JSON.stringify({
    schemaVersion: storage.schemaVersion,
    savedAt: new Date().toISOString(),
    data: { tournaments: { [tournament.id]: tournament } }
  });

  await page.addInitScript((value) => {
    localStorage.setItem("badmintonTournamentManagerV2", value);
  }, raw);
  await page.goto("/");
  await page.click('button[data-action="select"]');
  await page.click('nav button[data-tab="categories"]');
  await page.click('button[data-category-action="select"]');
  await page.click('nav button[data-tab="fixtures"]');

  const timeInput = page.locator('[data-field="time"]');
  await expect(timeInput).toHaveValue("10:00-10:20");
  await page.fill('[data-game-index="0"][data-game-side="1"]', "21");
  await page.fill('[data-game-index="0"][data-game-side="2"]', "10");
  await page.click('button[data-match-action="save"]');

  await expect(page.locator('[data-field="time"]')).toHaveValue("10:00-10:20");
  const storedTime = await page.evaluate(() => {
    const envelope = JSON.parse(localStorage.getItem("badmintonTournamentManagerV2"));
    return envelope.data.tournaments["time-open"].categories.singles.matches["match-a"].time;
  });
  expect(storedTime).toBe("10:00-10:20");
});

test("one-game result saves in one click, CSV preview and selection persist", async ({ page }) => {
  await createTournament(page, "Fix Open");
  await createCategory(page, "Fix Singles", "singles");
  await page.click("details summary");
  await page.fill("#csv-import-text", "player\nFix A\nFix B\nFix C\nFix D");
  await page.click("#csv-preview");
  await expect(page.locator("#csv-preview-result")).toContainText("Fix A");
  await page.click("#csv-confirm");
  await expect(page.locator("#player-list")).toContainText("Fix D");
  await page.click('nav button[data-tab="groups"]');
  await page.fill("#group-count", "1"); await page.fill("#group-size", "4");
  await page.selectOption("#group-allocation-method", "automatic");
  await page.click('#group-config-form button[type="submit"]');
  await page.click("#approve-groups");
  await page.click('nav button[data-tab="fixtures"]');
  await page.click('#fixture-config-form button[type="submit"]');
  await page.click('nav button[data-tab="standings"]');
  await page.selectOption("#games-per-match", "1");
  await page.click('#scoring-form button[type="submit"]');
  await page.click('nav button[data-tab="fixtures"]');
  const row = page.locator(".match-editor").first();
  await row.locator('[data-game-index="0"][data-game-side="1"]').fill("21");
  await row.locator('[data-game-index="0"][data-game-side="2"]').fill("10");
  await row.locator('[data-field="official-score"]').check();
  await row.locator('button[data-match-action="save"]').click();
  await expect(page.locator(".match-editor").first()).toContainText("Match winner");
  await page.reload();
  await expect(page.locator("#standings-context")).toContainText("Fix Singles");
});
