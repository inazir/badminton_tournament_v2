const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
let n = 0;
global.window = { crypto: { randomUUID: () => `archive-${++n}` } };
const Model = require("../../v2-model.js");
const Storage = require("../../v2-storage.js");

function seed() {
  const published = Model.createTournament({
    id: "archive-cup", name: "Archive Cup", status: "published"
  });
  const draft = Model.createTournament({ id: "keep-cup", name: "Keep Cup", status: "draft" });
  return Storage.validateStore({
    tournaments: { [published.id]: published, [draft.id]: draft }
  });
}

async function seedPage(page, data = seed()) {
  await page.addInitScript((store) => {
    if (localStorage.getItem("badmintonTournamentManagerV2")) return;
    localStorage.setItem("badmintonTournamentManagerV2", JSON.stringify(
      { schemaVersion: 2, savedAt: new Date().toISOString(), data: store }));
    localStorage.setItem("btm-selection", JSON.stringify({ t: "archive-cup", c: null }));
  }, data);
}

async function storedTournament(page, id) {
  return page.evaluate((tournamentId) => {
    const raw = localStorage.getItem("badmintonTournamentManagerV2");
    return JSON.parse(raw).data.tournaments[tournamentId];
  }, id);
}

test("archive hides from active list, survives reload, and restore returns previous status", async ({ page }) => {
  await seedPage(page);
  let acceptDialog = false;
  let dialogMessage = "";
  page.on("dialog", async (dialog) => {
    dialogMessage = dialog.message();
    if (acceptDialog) await dialog.accept();
    else await dialog.dismiss();
  });
  await page.goto("/");

  const active = page.locator("#tournament-list");
  const archived = page.locator("#archived-tournament-list");
  await expect(active).toContainText("Archive Cup");
  await expect(active).toContainText("Keep Cup");
  await expect(archived).toContainText("No archived tournaments.");
  await expect(page.locator('#tournament-list [data-tournament-id="archive-cup"]'))
    .toHaveClass(/selected/);
  await expect(page.locator("#archived-tournaments")).toContainText("public link is inaccessible");

  // Cancelling the confirmation keeps the tournament active.
  await page.locator('[data-tournament-id="archive-cup"] [data-action="archive"]').click();
  expect(dialogMessage).toContain("disappear from the active tournament list");
  expect(dialogMessage).toContain("all its data will be preserved");
  expect(dialogMessage).toContain("public link will become inaccessible");
  expect(dialogMessage).toContain("can be restored later");
  await expect(active).toContainText("Archive Cup");

  acceptDialog = true;
  await page.locator('[data-tournament-id="archive-cup"] [data-action="archive"]').click();
  await expect(active).not.toContainText("Archive Cup");
  await expect(active).toContainText("Keep Cup");
  await expect(archived).toContainText("Archive Cup");
  await expect(archived).toContainText("archived (was published)");
  await expect(archived.locator('[data-action="restore"]')).toBeVisible();
  await expect(archived.locator('[data-action="copy-public-link"]')).toHaveCount(0);
  // Selection of the archived tournament is cleared.
  await expect(page.locator("#category-context")).toHaveText("Select a tournament first.");
  await expect.poll(async () => (await storedTournament(page, "archive-cup")).status)
    .toBe("archived");
  expect((await storedTournament(page, "archive-cup")).preArchiveStatus).toBe("published");

  await page.reload();
  await expect(page.locator("#tournament-list")).not.toContainText("Archive Cup");
  await expect(page.locator("#archived-tournament-list")).toContainText("Archive Cup");

  await page.locator('#archived-tournament-list [data-action="restore"]').click();
  await expect(page.locator("#tournament-list")).toContainText("Archive Cup");
  await expect(page.locator("#tournament-list")).toContainText("published");
  await expect(page.locator("#archived-tournament-list"))
    .toContainText("No archived tournaments.");
  await expect.poll(async () => (await storedTournament(page, "archive-cup")).status)
    .toBe("published");
  expect("preArchiveStatus" in (await storedTournament(page, "archive-cup"))).toBe(false);

  await page.reload();
  await expect(page.locator("#tournament-list")).toContainText("Archive Cup");
});

test("archiving via the edit form records the old status and restore clears it", async ({ page }) => {
  await seedPage(page);
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/");

  await page.locator('[data-tournament-id="keep-cup"] [data-action="edit"]').click();
  await page.locator("#tournament-status").selectOption("archived");
  await page.locator("#save-tournament").click();
  await expect(page.locator("#tournament-list")).not.toContainText("Keep Cup");
  await expect(page.locator("#archived-tournament-list"))
    .toContainText("archived (was draft)");
  await expect.poll(async () => (await storedTournament(page, "keep-cup")).preArchiveStatus)
    .toBe("draft");

  await page.locator('#archived-tournament-list [data-action="restore"]').click();
  await expect(page.locator("#tournament-list")).toContainText("Keep Cup");
  await expect.poll(async () => (await storedTournament(page, "keep-cup")).status)
    .toBe("draft");
  expect("preArchiveStatus" in (await storedTournament(page, "keep-cup"))).toBe(false);
});

test("export and import retain archived status and preArchiveStatus", async ({ page }, testInfo) => {
  const data = seed();
  Model.archiveTournament(data.tournaments["archive-cup"]);
  await seedPage(page, data);
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/");
  await expect(page.locator("#archived-tournament-list")).toContainText("Archive Cup");

  const downloadPromise = page.waitForEvent("download");
  await page.locator("#export-backup").click();
  const download = await downloadPromise;
  const backupPath = testInfo.outputPath("archive-backup.json");
  await download.saveAs(backupPath);
  const backup = JSON.parse(fs.readFileSync(backupPath, "utf8"));
  expect(backup.data.tournaments["archive-cup"].status).toBe("archived");
  expect(backup.data.tournaments["archive-cup"].preArchiveStatus).toBe("published");

  // Restore, then import the backup: the tournament must come back archived.
  await page.locator('#archived-tournament-list [data-action="restore"]').click();
  await expect(page.locator("#tournament-list")).toContainText("Archive Cup");
  await page.locator("#import-backup-file").setInputFiles(backupPath);
  await expect(page.locator("#import-backup")).toBeEnabled();
  await page.locator("#import-backup").click();
  await expect(page.locator("#archived-tournament-list")).toContainText("Archive Cup");
  await expect(page.locator("#tournament-list")).not.toContainText("Archive Cup");
  await expect.poll(async () => (await storedTournament(page, "archive-cup")).status)
    .toBe("archived");
  expect((await storedTournament(page, "archive-cup")).preArchiveStatus).toBe("published");
});

test("tab labels are fully visible and never clipped or overlapped", async ({ page }, testInfo) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Badminton Tournament Manager");
  await expect(page.locator("header h1")).toHaveText("Badminton Tournament Manager");
  await expect(page.locator("header")).not.toContainText("Version 2");
  for (const width of [1280, 900, 768, 412, 360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const geometry = await page.evaluate(() => {
      const nav = document.querySelector(".v2-nav");
      const navRect = nav.getBoundingClientRect();
      const buttons = [...nav.querySelectorAll("button")].filter(b=>b.offsetParent!==null).map((button) => {
        const rect = button.getBoundingClientRect();
        return {
          label: button.textContent.trim(),
          left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
          scrollWidth: button.scrollWidth, clientWidth: button.clientWidth
        };
      });
      return {
        navLeft: navRect.left, navRight: navRect.right,
        navScrollWidth: nav.scrollWidth, navClientWidth: nav.clientWidth,
        buttons
      };
    });
    expect(geometry.navScrollWidth, `nav scrolls horizontally at ${width}px`)
      .toBeLessThanOrEqual(geometry.navClientWidth + 1);
    for (const button of geometry.buttons) {
      expect(button.scrollWidth, `"${button.label}" clipped at ${width}px`)
        .toBeLessThanOrEqual(button.clientWidth + 1);
      expect(button.left, `"${button.label}" starts outside nav at ${width}px`)
        .toBeGreaterThanOrEqual(geometry.navLeft - 1);
      expect(button.right, `"${button.label}" ends outside nav at ${width}px`)
        .toBeLessThanOrEqual(geometry.navRight + 1);
    }
    for (let i = 0; i < geometry.buttons.length; i++) {
      for (let j = i + 1; j < geometry.buttons.length; j++) {
        const a = geometry.buttons[i];
        const b = geometry.buttons[j];
        const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        expect(overlapX <= 1 || overlapY <= 1,
          `"${a.label}" overlaps "${b.label}" at ${width}px`).toBe(true);
      }
    }
    if (width === 1280 || width === 360) {
      const nav = page.locator(".v2-nav");
      await testInfo.attach(`tab-nav-${width}px`, {
        body: await nav.screenshot(), contentType: "image/png"
      });
    }
  }
});
