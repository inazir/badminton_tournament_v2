const { test, expect } = require('@playwright/test');

test('Tournament creation: create a new E2E Men\'s Doubles Test', async ({ page }) => {
  // Navigate to the app - fresh Playwright context gives isolated LocalStorage
  await page.goto('/');

  // Wait for the application to load
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('h1')).toHaveText('Badminton Tournament Manager');
  await expect(page.locator('#sync-status')).toBeVisible();

  // 1. Open the tournaments tab
  await page.click('nav button[data-tab="tournaments"]');

  // 2. Click #new-tournament
  await page.click('#new-tournament');

  // Wait for the form to appear
  await expect(page.locator('#tournament-form')).toBeVisible();

  // 3. Fill #tournament-name with 'E2E Men\'s Doubles Test'
  await page.fill('#tournament-name', 'E2E Men\'s Doubles Test');

  // 4. Fill valid future dates
  await page.fill('#tournament-start', '2027-01-01');
  await page.fill('#tournament-end', '2027-12-31');

  // 5. Set status to draft
  await page.selectOption('#tournament-status', 'draft');

  // 6. Submit #tournament-form via its save button
  await page.click('#save-tournament');

  // 7. Verify #tournament-list contains exactly one matching tournament
  await expect(page.locator('#tournament-list')).toContainText('E2E Men\'s Doubles Test');
  const tournamentItems = page.locator('#tournament-list .list-item');
  await expect(tournamentItems).toHaveCount(1);
});

test("Create a Men's Doubles category", async ({ page }) => {
  // Navigate to the app - fresh Playwright context gives isolated LocalStorage
  await page.goto('/');

  // Wait for the application to load
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('h1')).toHaveText('Badminton Tournament Manager');
  await expect(page.locator('#sync-status')).toBeVisible();

  // 1. Create a tournament named 'E2E Category Test'
  await page.click('nav button[data-tab="tournaments"]');
  await page.click('#new-tournament');
  await expect(page.locator('#tournament-form')).toBeVisible();
  await page.fill('#tournament-name', 'E2E Category Test');
  await page.fill('#tournament-start', '2027-01-01');
  await page.fill('#tournament-end', '2027-12-31');
  await page.selectOption('#tournament-status', 'draft');
  await page.click('#save-tournament');
  await expect(page.locator('#tournament-list')).toContainText('E2E Category Test');

  // 2. Open the Categories tab
  await page.click('nav button[data-tab="categories"]');

  // 3. Click #new-category
  await page.click('#new-category');

  // Wait for the form to appear
  await expect(page.locator('#category-form')).toBeVisible();

  // 4. Fill #category-name with "Men's Doubles"
  await page.fill('#category-name', "Men's Doubles");

  // 5. Set #category-type to doubles
  await page.selectOption('#category-type', 'doubles');

  // 6. Submit the category form
  await page.click('#save-category');

  // 7. Verify the category appears in #category-list
  await expect(page.locator('#category-list')).toContainText("Men's Doubles");

  // 8. Select the newly created category and verify it becomes active
  await page.click('button[data-category-action="select"]');

  // Verify the participant context now shows the selected category (active state)
  const participantContext = page.locator('#participant-context');
  await expect(participantContext).toContainText("Men's Doubles");
});

test("Add a player to Men's Doubles category", async ({ page }) => {
  // Navigate to the app - fresh Playwright context gives isolated LocalStorage
  await page.goto('/');

  // Wait for the application to load
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('h1')).toHaveText('Badminton Tournament Manager');
  await expect(page.locator('#sync-status')).toBeVisible();

  // 1. Create a tournament named 'E2E Player Test'
  await page.click('nav button[data-tab="tournaments"]');
  await page.click('#new-tournament');
  await expect(page.locator('#tournament-form')).toBeVisible();
  await page.fill('#tournament-name', 'E2E Player Test');
  await page.fill('#tournament-start', '2027-01-01');
  await page.fill('#tournament-end', '2027-12-31');
  await page.selectOption('#tournament-status', 'draft');
  await page.click('#save-tournament');
  await expect(page.locator('#tournament-list')).toContainText('E2E Player Test');

  // 2. Create and select a Men's Doubles category
  await page.click('nav button[data-tab="categories"]');
  await page.click('#new-category');
  await expect(page.locator('#category-form')).toBeVisible();
  await page.fill('#category-name', "Men's Doubles");
  await page.selectOption('#category-type', 'doubles');
  await page.click('#save-category');
  await expect(page.locator('#category-list')).toContainText("Men's Doubles");

  // Select the newly created category to activate it
  await page.click('button[data-category-action="select"]');
  const participantContext = page.locator('#participant-context');
  await expect(participantContext).toContainText("Men's Doubles");

  // 3. Open the Participants tab
  await page.click('nav button[data-tab="participants"]');

  // 4. Click #add-player
  await page.click('#add-player');

  // Wait for the player form to appear
  await expect(page.locator('#player-form')).toBeVisible();

  // 5. Fill #player-name with 'E2E Player 01'
  await page.fill('#player-name', 'E2E Player 01');

  // Submit the player form
  await page.click('form#player-form button[type="submit"]');

  // 6. Verify the player appears in the participant list
  await expect(page.locator('#player-list')).toContainText('E2E Player 01');
});

test("Create a doubles team using two existing players", async ({ page }) => {
  // Navigate to the app - fresh Playwright context gives isolated LocalStorage
  await page.goto('/');

  // Wait for the application to load
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('h1')).toHaveText('Badminton Tournament Manager');
  await expect(page.locator('#sync-status')).toBeVisible();

  // 1. Create a tournament named 'E2E Team Test'
  await page.click('nav button[data-tab="tournaments"]');
  await page.click('#new-tournament');
  await expect(page.locator('#tournament-form')).toBeVisible();
  await page.fill('#tournament-name', 'E2E Team Test');
  await page.fill('#tournament-start', '2027-01-01');
  await page.fill('#tournament-end', '2027-12-31');
  await page.selectOption('#tournament-status', 'draft');
  await page.click('#save-tournament');
  await expect(page.locator('#tournament-list')).toContainText('E2E Team Test');

  // 2. Create and select a Men's Doubles category
  await page.click('nav button[data-tab="categories"]');
  await page.click('#new-category');
  await expect(page.locator('#category-form')).toBeVisible();
  await page.fill('#category-name', "Men's Doubles");
  await page.selectOption('#category-type', 'doubles');
  await page.click('#save-category');
  await expect(page.locator('#category-list')).toContainText("Men's Doubles");

  // Select the newly created category to activate it
  await page.click('button[data-category-action="select"]');
  const participantContext = page.locator('#participant-context');
  await expect(participantContext).toContainText("Men's Doubles");

  // 3. Add two unique players to the category
  await page.click('nav button[data-tab="participants"]');
  await page.click('#add-player');
  await expect(page.locator('#player-form')).toBeVisible();
  await page.fill('#player-name', 'E2E Player 01');
  await page.click('form#player-form button[type="submit"]');
  await expect(page.locator('#player-list')).toContainText('E2E Player 01');

  await page.click('#add-player');
  await expect(page.locator('#player-form')).toBeVisible();
  await page.fill('#player-name', 'E2E Player 02');
  await page.click('form#player-form button[type="submit"]');
  await expect(page.locator('#player-list')).toContainText('E2E Player 02');

  // 4. Open the team creation form
  await page.click('#add-team');
  await expect(page.locator('#team-form')).toBeVisible();

  // 5. Fill team name and select two different players
  await page.fill('#team-name', 'E2E Team 01');
  await page.selectOption('#team-player-1', { label: 'E2E Player 01' });
  await page.selectOption('#team-player-2', { label: 'E2E Player 02' });

  // 6. Submit the team form
  await page.click('form#team-form button[type="submit"]');

  // 7. Verify the team appears in the team list with the correct name and both players
  await expect(page.locator('#team-list')).toContainText('E2E Team 01');
  await expect(page.locator('#team-list')).toContainText('E2E Player 01');
  await expect(page.locator('#team-list')).toContainText('E2E Player 02');
});

test("Create 14 doubles teams with 28 unique players", async ({ page }) => {
  // Navigate to the app - fresh Playwright context gives isolated LocalStorage
  await page.goto('/');

  // Wait for the application to load
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('h1')).toHaveText('Badminton Tournament Manager');
  await expect(page.locator('#sync-status')).toBeVisible();

  // 1. Create a tournament
  await page.click('nav button[data-tab="tournaments"]');
  await page.click('#new-tournament');
  await expect(page.locator('#tournament-form')).toBeVisible();
  await page.fill('#tournament-name', 'E2E 14 Team Test');
  await page.fill('#tournament-start', '2027-01-01');
  await page.fill('#tournament-end', '2027-12-31');
  await page.selectOption('#tournament-status', 'draft');
  await page.click('#save-tournament');
  await expect(page.locator('#tournament-list')).toContainText('E2E 14 Team Test');

  // 2. Create and select a Men's Doubles category
  await page.click('nav button[data-tab="categories"]');
  await page.click('#new-category');
  await expect(page.locator('#category-form')).toBeVisible();
  await page.fill('#category-name', "Men's Doubles");
  await page.selectOption('#category-type', 'doubles');
  await page.click('#save-category');
  await expect(page.locator('#category-list')).toContainText("Men's Doubles");

  // Select the newly created category to activate it
  await page.click('button[data-category-action="select"]');
  const participantContext = page.locator('#participant-context');
  await expect(participantContext).toContainText("Men's Doubles");

  // 3. Add 28 unique players to the category
  await page.click('nav button[data-tab="participants"]');

  for (let i = 1; i <= 28; i++) {
    const playerNumber = String(i).padStart(2, '0');
    await page.click('#add-player');
    await expect(page.locator('#player-form')).toBeVisible();
    await page.fill('#player-name', `E2E Player ${playerNumber}`);
    await page.click('form#player-form button[type="submit"]');
    await expect(page.locator('#player-list')).toContainText(`E2E Player ${playerNumber}`);
  }

  // 4. Create 14 teams: Team N uses Players (2N-1) + (2N)
  for (let i = 1; i <= 14; i++) {
    const p1 = String(2 * i - 1).padStart(2, '0');
    const p2 = String(2 * i).padStart(2, '0');
    const teamNumber = String(i).padStart(2, '0');

    await page.click('#add-team');
    await expect(page.locator('#team-form')).toBeVisible();
    await page.fill('#team-name', `E2E Team ${teamNumber}`);
    await page.selectOption('#team-player-1', { label: `E2E Player ${p1}` });
    await page.selectOption('#team-player-2', { label: `E2E Player ${p2}` });
    await page.click('form#team-form button[type="submit"]');
    await expect(page.locator('#team-list')).toContainText(`E2E Team ${teamNumber}`);
  }

  // 5. Verify exactly 14 teams appear
  const teamItems = page.locator('#team-list .list-item');
  await expect(teamItems).toHaveCount(14);

  // 6 & 7. Verify every team has exactly two players, all 28 players used exactly once
  const allPlayerNames = [];
  for (let i = 1; i <= 14; i++) {
    const teamNumber = String(i).padStart(2, '0');
    const p1 = String(2 * i - 1).padStart(2, '0');
    const p2 = String(2 * i).padStart(2, '0');

    const teamItem = teamItems.filter({ hasText: `E2E Team ${teamNumber}` });
    await expect(teamItem).toHaveCount(1);

    const playerNames = await teamItem.locator('p').innerText();
    const names = playerNames.split(' & ');
    expect(names.length).toBe(2);
    allPlayerNames.push(...names);

    await expect(teamItem).toContainText(`E2E Player ${p1}`);
    await expect(teamItem).toContainText(`E2E Player ${p2}`);
  }

  // Verify all 28 players are used exactly once, no duplicates
  const expectedPlayers = [];
  for (let i = 1; i <= 28; i++) {
    expectedPlayers.push(`E2E Player ${String(i).padStart(2, '0')}`);
  }
  expect(allPlayerNames.sort()).toEqual(expectedPlayers.sort());
});
test("Create two doubles teams with four unique players", async ({ page }) => {
  // Navigate to the app - fresh Playwright context gives isolated LocalStorage
  await page.goto('/');

  // Wait for the application to load
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('h1')).toHaveText('Badminton Tournament Manager');
  await expect(page.locator('#sync-status')).toBeVisible();

  // 1. Create a tournament named 'E2E Two Team Test'
  await page.click('nav button[data-tab="tournaments"]');
  await page.click('#new-tournament');
  await expect(page.locator('#tournament-form')).toBeVisible();
  await page.fill('#tournament-name', 'E2E Two Team Test');
  await page.fill('#tournament-start', '2027-01-01');
  await page.fill('#tournament-end', '2027-12-31');
  await page.selectOption('#tournament-status', 'draft');
  await page.click('#save-tournament');
  await expect(page.locator('#tournament-list')).toContainText('E2E Two Team Test');

  // 2. Create and select a Men's Doubles category
  await page.click('nav button[data-tab="categories"]');
  await page.click('#new-category');
  await expect(page.locator('#category-form')).toBeVisible();
  await page.fill('#category-name', "Men's Doubles");
  await page.selectOption('#category-type', 'doubles');
  await page.click('#save-category');
  await expect(page.locator('#category-list')).toContainText("Men's Doubles");

  // Select the newly created category to activate it
  await page.click('button[data-category-action="select"]');
  const participantContext = page.locator('#participant-context');
  await expect(participantContext).toContainText("Men's Doubles");

  // 3. Add four unique players to the category
  await page.click('nav button[data-tab="participants"]');

  await page.click('#add-player');
  await expect(page.locator('#player-form')).toBeVisible();
  await page.fill('#player-name', 'E2E Player 01');
  await page.click('form#player-form button[type="submit"]');
  await expect(page.locator('#player-list')).toContainText('E2E Player 01');

  await page.click('#add-player');
  await expect(page.locator('#player-form')).toBeVisible();
  await page.fill('#player-name', 'E2E Player 02');
  await page.click('form#player-form button[type="submit"]');
  await expect(page.locator('#player-list')).toContainText('E2E Player 02');

  await page.click('#add-player');
  await expect(page.locator('#player-form')).toBeVisible();
  await page.fill('#player-name', 'E2E Player 03');
  await page.click('form#player-form button[type="submit"]');
  await expect(page.locator('#player-list')).toContainText('E2E Player 03');

  await page.click('#add-player');
  await expect(page.locator('#player-form')).toBeVisible();
  await page.fill('#player-name', 'E2E Player 04');
  await page.click('form#player-form button[type="submit"]');
  await expect(page.locator('#player-list')).toContainText('E2E Player 04');

  // 4. Create Team 01 using Players 01 and 02
  await page.click('#add-team');
  await expect(page.locator('#team-form')).toBeVisible();
  await page.fill('#team-name', 'E2E Team 01');
  await page.selectOption('#team-player-1', { label: 'E2E Player 01' });
  await page.selectOption('#team-player-2', { label: 'E2E Player 02' });
  await page.click('form#team-form button[type="submit"]');
  await expect(page.locator('#team-list')).toContainText('E2E Team 01');

  // Create Team 02 using Players 03 and 04
  await page.click('#add-team');
  await expect(page.locator('#team-form')).toBeVisible();
  await page.fill('#team-name', 'E2E Team 02');
  await page.selectOption('#team-player-1', { label: 'E2E Player 03' });
  await page.selectOption('#team-player-2', { label: 'E2E Player 04' });
  await page.click('form#team-form button[type="submit"]');
  await expect(page.locator('#team-list')).toContainText('E2E Team 02');

  // 5. Verify both teams appear in #team-list
  const teamList = page.locator('#team-list');
  await expect(teamList).toContainText('E2E Team 01');
  await expect(teamList).toContainText('E2E Team 02');

  // 6. Verify each team contains its correct two players
  await expect(page.locator('#team-list')).toContainText('E2E Player 01');
  await expect(page.locator('#team-list')).toContainText('E2E Player 02');
  await expect(page.locator('#team-list')).toContainText('E2E Player 03');
  await expect(page.locator('#team-list')).toContainText('E2E Player 04');

  // 7. Verify Team 01 does not use Team 02's players (and vice versa)
  const team01Item = page.locator('#team-list .list-item').filter({ hasText: 'E2E Team 01' });
  await expect(team01Item).toContainText('E2E Player 01');
  await expect(team01Item).toContainText('E2E Player 02');
  await expect(team01Item).not.toContainText('E2E Player 03');
  await expect(team01Item).not.toContainText('E2E Player 04');

  const team02Item = page.locator('#team-list .list-item').filter({ hasText: 'E2E Team 02' });
  await expect(team02Item).toContainText('E2E Player 03');
  await expect(team02Item).toContainText('E2E Player 04');
  await expect(team02Item).not.toContainText('E2E Player 01');
  await expect(team02Item).not.toContainText('E2E Player 02');
});
