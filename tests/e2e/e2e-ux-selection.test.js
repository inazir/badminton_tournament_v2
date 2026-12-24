const { test, expect } = require("@playwright/test");
const { openTab } = require("./helpers");
let n = 0;
global.window = { crypto: { randomUUID: () => `ux-${++n}` } };
const Model = require("../../v2-model.js");
const Storage = require("../../v2-storage.js");

function seed() {
  const winter = Model.createTournament({ id: "winter", name: "Winter Cup", status: "published" });
  winter.categories = {
    mens: Model.createCategory({ id: "mens", name: "Men's Doubles", type: "doubles" }),
    womens: Model.createCategory({ id: "womens", name: "Women's Singles", type: "singles" })
  };
  const summer = Model.createTournament({ id: "summer", name: "Summer Cup", status: "draft" });
  summer.categories = {
    mixed: Model.createCategory({ id: "mixed", name: "Mixed Doubles", type: "doubles" })
  };
  const old = Model.createTournament({ id: "old", name: "Old Cup", status: "archived" });
  old.categories = {
    legacy: Model.createCategory({ id: "legacy", name: "Legacy", type: "singles" })
  };
  return Storage.validateStore({
    tournaments: { winter, summer, old }
  });
}

async function seedPage(page) {
  await page.addInitScript((store) => {
    if (localStorage.getItem("badmintonTournamentManagerV2")) return;
    localStorage.setItem("badmintonTournamentManagerV2", JSON.stringify(
      { schemaVersion: 2, savedAt: new Date().toISOString(), data: store }));
    localStorage.setItem("btm-selection", JSON.stringify({ t: "winter", c: "mens" }));
  }, seed());
}

// Real tap on card body text: the stretched title button covers it, so
// locator.click() would fail its hit-target check; tap by coordinates.
async function tapCardBody(page, locator) {
  const box = await locator.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function persistedSelection(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem("btm-selection")));
}

test("title home-link goes to tournaments and scrolls top; scorer mode only scrolls", async ({ page }) => {
  await seedPage(page);
  await page.goto("/");
  await openTab(page, "settings");
  await expect(page.locator("#settings")).toHaveClass(/active/);
  await page.evaluate(() => window.scrollTo(0, 600));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

  await page.locator("#home-link").click();
  await expect(page.locator("#tournaments")).toHaveClass(/active/);
  await expect(page.locator('nav button[data-tab="tournaments"]')).toHaveClass(/active/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

  // Scorer mode: title must not reveal/switch to organizer tabs.
  await openTab(page, "settings");
  await page.evaluate(() => {
    document.body.classList.add("scorer-mode");
    window.scrollTo(0, 600);
  });
  await page.locator("#home-link").click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.evaluate(() => document.body.classList.remove("scorer-mode"));
  await expect(page.locator("#settings")).toHaveClass(/active/);
  await expect(page.locator("#tournaments")).not.toHaveClass(/active/);
});

test("title home-link still works when stored data is unreadable (guard allows it)", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("badmintonTournamentManagerV2", "{not-json");
  });
  await page.goto("/");
  await expect(page.locator("#sync-status")).toContainText("Export the preserved recovery copy");
  await openTab(page, "settings");
  await expect(page.locator("#settings")).toHaveClass(/active/);
  await page.locator("#home-link").click();
  await expect(page.locator("#tournaments")).toHaveClass(/active/);
});

test("tournament and category cards tap to select; actions stay clickable; archived has no select", async ({ page }) => {
  await seedPage(page);
  await page.goto("/");

  const winter = page.locator('[data-tournament-id="winter"]');
  const summer = page.locator('[data-tournament-id="summer"]');
  await expect(winter).toHaveClass(/selected/);
  await expect(winter.locator(".active-badge")).toHaveText("✓ Active");
  await expect(winter.locator('h3 button[data-action="select"]')).toHaveAttribute("aria-pressed", "true");
  await expect(summer).not.toHaveClass(/selected/);
  await expect(summer.locator(".active-badge")).toHaveCount(0);
  await expect(summer.locator('h3 button[data-action="select"]')).toHaveAttribute("aria-pressed", "false");

  // Tap the card body (not the title, not an action button).
  await tapCardBody(page, summer.locator("p").first());
  await expect(summer).toHaveClass(/selected/);
  await expect(summer.locator(".active-badge")).toHaveText("✓ Active");
  await expect(summer.locator('h3 button[data-action="select"]')).toHaveAttribute("aria-pressed", "true");
  await expect(winter).not.toHaveClass(/selected/);
  expect(await persistedSelection(page)).toEqual({ t: "summer", c: null });

  // Action buttons sit above the stretched title button: Edit opens Winter
  // without changing the selection.
  await winter.locator('[data-action="edit"]').click();
  await expect(page.locator("#tournament-form")).toBeVisible();
  await expect(page.locator("#tournament-name")).toHaveValue("Winter Cup");
  await expect(summer).toHaveClass(/selected/);
  await page.locator("#cancel-tournament").click();

  // Category card tap selects and re-renders the selected state.
  await openTab(page, "categories");
  const mixed = page.locator('[data-category-card-id="mixed"]');
  await expect(mixed).not.toHaveClass(/selected/);
  await tapCardBody(page, mixed.locator("p"));
  await expect(mixed).toHaveClass(/selected/);
  await expect(mixed.locator(".active-badge")).toHaveText("✓ Active");
  await expect(mixed.locator('h3 button[data-category-action="select"]'))
    .toHaveAttribute("aria-pressed", "true");
  expect(await persistedSelection(page)).toEqual({ t: "summer", c: "mixed" });

  // Re-tapping the already selected tournament keeps its category.
  await openTab(page, "tournaments");
  await tapCardBody(page, summer.locator("p").first());
  expect(await persistedSelection(page)).toEqual({ t: "summer", c: "mixed" });
  await openTab(page, "categories");
  await expect(mixed).toHaveClass(/selected/);

  // Archived card: plain title, no select action, tapping changes nothing.
  await openTab(page, "tournaments");
  const archived = page.locator('[data-archived-tournament-id="old"]');
  await expect(archived.locator("h3 button")).toHaveCount(0);
  await expect(archived.locator('[data-action="select"]')).toHaveCount(0);
  await tapCardBody(page, archived.locator("p").first());
  expect(await persistedSelection(page)).toEqual({ t: "summer", c: "mixed" });
  await expect(summer).toHaveClass(/selected/);
});

test("settings selectors switch the global selection and exclude archived", async ({ page }) => {
  await seedPage(page);
  await page.goto("/");
  await openTab(page, "settings");

  const tournamentSelect = page.locator("#settings-tournament");
  const categorySelect = page.locator("#settings-category");
  // Selectors sit above the settings cards.
  const selectorsAboveScoring = await page.evaluate(() => {
    const selectors = document.querySelector(".settings-selectors");
    const scoring = document.querySelector("#scoring-form").closest(".card");
    return Boolean(selectors.compareDocumentPosition(scoring) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(selectorsAboveScoring).toBe(true);

  await expect(tournamentSelect).toHaveValue("winter");
  await expect(categorySelect).toHaveValue("mens");
  await expect(tournamentSelect.locator("option")).toHaveText(
    ["Select tournament", "Winter Cup", "Summer Cup"]);
  await expect(categorySelect.locator("option")).toHaveText(
    ["Select category", "Men's Doubles", "Women's Singles"]);
  await expect(page.locator("#settings-context"))
    .toHaveText("Configuring category: Winter Cup / Men's Doubles");

  // Category switch: same global selection, dependents re-render, stay in Settings.
  await categorySelect.selectOption("womens");
  await expect(page.locator("#settings")).toHaveClass(/active/);
  await expect(page.locator("#settings-context"))
    .toHaveText("Configuring category: Winter Cup / Women's Singles");
  await expect(page.locator("#participant-context")).toHaveText("Winter Cup / Women's Singles (singles)");
  await expect(page.locator('[data-category-card-id="womens"]')).toHaveClass(/selected/);
  expect(await persistedSelection(page)).toEqual({ t: "winter", c: "womens" });

  // Tournament switch clears the category and repopulates the category select.
  await tournamentSelect.selectOption("summer");
  await expect(page.locator("#settings")).toHaveClass(/active/);
  await expect(categorySelect).toHaveValue("");
  await expect(categorySelect.locator("option")).toHaveText(["Select category", "Mixed Doubles"]);
  await expect(page.locator("#settings-context")).toHaveText("Select a category first.");
  await expect(page.locator("#scoring-form")).toBeHidden();
  expect(await persistedSelection(page)).toEqual({ t: "summer", c: null });

  await categorySelect.selectOption("mixed");
  await expect(page.locator("#settings-context"))
    .toHaveText("Configuring category: Summer Cup / Mixed Doubles");
  await expect(page.locator("#scoring-form")).toBeVisible();
  expect(await persistedSelection(page)).toEqual({ t: "summer", c: "mixed" });
});

test("settings switch confirms unsaved edits and keeps context when cancelled", async ({ page }) => {
  await seedPage(page);
  let acceptDialog = false;
  const dialogMessages = [];
  page.on("dialog", async (dialog) => {
    dialogMessages.push(dialog.message());
    if (acceptDialog) await dialog.accept();
    else await dialog.dismiss();
  });
  await page.goto("/");
  await openTab(page, "settings");

  // Unsaved scoring edit: cancelling keeps selection, context and the edit.
  await page.fill("#game-points-to-win", "15");
  await page.locator("#settings-category").selectOption("womens");
  expect(dialogMessages.at(-1)).toContain("unsaved Settings edits for Winter Cup / Men's Doubles");
  await expect(page.locator("#settings-category")).toHaveValue("mens");
  await expect(page.locator("#settings-context"))
    .toHaveText("Configuring category: Winter Cup / Men's Doubles");
  await expect(page.locator("#game-points-to-win")).toHaveValue("15");
  expect(await persistedSelection(page)).toEqual({ t: "winter", c: "mens" });

  // Accepting discards the edit and switches.
  acceptDialog = true;
  await page.locator("#settings-category").selectOption("womens");
  await expect(page.locator("#settings-category")).toHaveValue("womens");
  await expect(page.locator("#settings-context"))
    .toHaveText("Configuring category: Winter Cup / Women's Singles");
  await expect(page.locator("#game-points-to-win")).toHaveValue("21");

  // Unsaved playoff edit is confirmed too.
  acceptDialog = false;
  await page.fill("#qualifying-positions", "3");
  await page.locator("#settings-tournament").selectOption("summer");
  expect(dialogMessages.at(-1)).toContain("unsaved Settings edits for Winter Cup / Women's Singles");
  await expect(page.locator("#settings-tournament")).toHaveValue("winter");
  await expect(page.locator("#qualifying-positions")).toHaveValue("3");
  expect(await persistedSelection(page)).toEqual({ t: "winter", c: "womens" });
});
