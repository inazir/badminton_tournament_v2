const { test, expect } = require("@playwright/test");
const { openTab } = require("./helpers.js");
let n = 0;
global.window = { crypto: { randomUUID: () => `sched-${++n}` } };
const Model = require("../../v2-model.js");
const Storage = require("../../v2-storage.js");

// One category, four singles players, one group (6 fixtures), two courts.
function seed() {
  const tournament = Model.createTournament({
    id: "cup", name: "Schedule Cup", status: "published"
  });
  tournament.courts = {
    court1: { id: "court1", name: "Court 1" },
    court2: { id: "court2", name: "Court 2" }
  };
  tournament.scheduling = {
    startTime: "09:00", matchDurationMinutes: 12, minRestMinutes: 12,
    warningsEnabled: true
  };
  const men = Model.createCategory({ id: "men", name: "Men", type: "singles" });
  ["A", "B", "C", "D"].forEach((name, i) => {
    men.participants[`p${i + 1}`] = { id: `p${i + 1}`, name: `Player ${name}`, sortOrder: i };
  });
  men.groups = { g1: { id: "g1", name: "Group A", entrantIds: ["p1", "p2", "p3", "p4"] } };
  men.groupConfig = { groupCount: 1, groupSize: 4, allocationMethod: "manual", approved: true };
  const schedule = Model.generateRoundRobin(men.groups.g1, "single");
  men.fixtures = {
    type: "round-robin", roundRobinType: "single",
    groups: { g1: { rounds: 3, byes: schedule.byes } }
  };
  men.matches = Object.fromEntries(schedule.matches.map((m) => [m.id, m]));
  tournament.categories = { men };
  Model.assignMatchNumbers(tournament);
  return Storage.validateStore({ tournaments: { cup: tournament } });
}

async function storedMatches(page) {
  return page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem("badmintonTournamentManagerV2")).data;
    return Object.values(data.tournaments.cup.categories.men.matches)
      .sort((a, b) => a.match_number - b.match_number)
      .map((m) => ({
        number: m.match_number,
        time: m.time || "",
        courtId: m.courtId || "",
        court: m.court || "",
        scheduleLocked: Boolean(m.scheduleLocked)
      }));
  });
}

async function openAutoSchedule(page) {
  await page.goto("/");
  await openTab(page, "fixtures");
  await expect(page.locator("#fixture-list")).toContainText("M1 · Men");
  const panel = page.locator("#auto-schedule-panel");
  await expect(panel.locator("summary")).toContainText("Auto-schedule (whole tournament)");
  await panel.locator("summary").click();
  await expect(page.locator("#auto-schedule-start")).toBeVisible();
  return panel;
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

test("preview then cancel leaves every match time and court unchanged", async ({ page }) => {
  await openAutoSchedule(page);
  // Saved scheduling settings seed the panel defaults.
  await expect(page.locator("#auto-schedule-start")).toHaveValue("09:00");
  await expect(page.locator("#auto-schedule-duration")).toHaveValue("12");
  await expect(page.locator("#auto-schedule-rest")).toHaveValue("12");
  await expect(page.locator("#auto-schedule-apply")).toBeDisabled();

  await page.locator("#auto-schedule-preview").click();
  const preview = page.locator("#auto-schedule-preview-area");
  await expect(preview).toContainText("Finish");
  await expect(preview).toContainText("M1");
  await expect(preview).toContainText("Court");
  await expect(page.locator("#auto-schedule-apply")).toBeEnabled();
  // Preview alone must not write anything.
  expect((await storedMatches(page)).every((m) => !m.time && !m.courtId)).toBe(true);

  await page.locator("#auto-schedule-cancel").click();
  await expect(preview).toBeEmpty();
  await expect(page.locator("#auto-schedule-apply")).toBeDisabled();
  const stored = await storedMatches(page);
  expect(stored).toHaveLength(6);
  expect(stored.every((m) => !m.time && !m.courtId && !m.court)).toBe(true);
});

test("preview then apply sets times and courts, and a manual edit pins the match", async ({ page }) => {
  await openAutoSchedule(page);
  await page.locator("#auto-schedule-start").fill("09:00");
  await page.locator("#auto-schedule-duration").fill("12");
  await page.locator("#auto-schedule-rest").fill("12");
  await page.locator("#auto-schedule-preview").click();
  await expect(page.locator("#auto-schedule-preview-area")).toContainText("6 assignment(s)");
  await page.locator("#auto-schedule-apply").click();

  await expect.poll(async () =>
    (await storedMatches(page)).every((m) => /^\d{2}:\d{2}$/.test(m.time)
      && ["court1", "court2"].includes(m.courtId) && m.court)).toBe(true);
  await expect(page.locator("#auto-schedule-apply")).toBeDisabled();
  const applied = await storedMatches(page);
  expect(applied[0].time).toBe("09:00");

  await page.reload();
  await openTab(page, "fixtures");
  const firstMatch = page.locator(".match-editor").first();
  await expect(firstMatch.locator('[data-field="time"]')).toHaveValue(applied[0].time);
  await expect(firstMatch.locator('[data-field="court"]')).toHaveValue(applied[0].courtId);
  await expect(firstMatch).not.toContainText("Pinned");

  // Manual time edit pins the match; Unpin clears the pin again.
  await firstMatch.locator('[data-field="time"]').fill("08:30");
  await firstMatch.locator('[data-match-action="save"]').click();
  await expect(page.locator(".match-editor").first()).toContainText("Pinned");
  await expect(page.locator(".match-editor").first()
    .locator('[data-match-action="unpin"]')).toBeVisible();
  await expect.poll(async () => (await storedMatches(page))[0].scheduleLocked).toBe(true);
  expect((await storedMatches(page))[0].time).toBe("08:30");

  await page.locator(".match-editor").first().locator('[data-match-action="unpin"]').click();
  await expect(page.locator(".match-editor").first()).not.toContainText("Pinned");
  await expect.poll(async () => (await storedMatches(page))[0].scheduleLocked).toBe(false);
});
