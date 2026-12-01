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
test("Men's Doubles: allocate 14 teams into two groups and generate 42 fixtures", async ({ page }) => {
  // Navigate to the app - fresh Playwright context gives isolated LocalStorage
  await page.goto('/');

  // Wait for the application to load
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('h1')).toHaveText('Badminton Tournament Manager');
  await expect(page.locator('#sync-status')).toBeVisible();

  // 1. Create tournament 'E2E Group Allocation Test'
  await page.click('nav button[data-tab="tournaments"]');
  await page.click('#new-tournament');
  await expect(page.locator('#tournament-form')).toBeVisible();
  await page.fill('#tournament-name', 'E2E Group Allocation Test');
  await page.fill('#tournament-start', '2027-01-01');
  await page.fill('#tournament-end', '2027-12-31');
  await page.selectOption('#tournament-status', 'draft');
  await page.click('#save-tournament');
  await expect(page.locator('#tournament-list')).toContainText('E2E Group Allocation Test');

  // 2. Create and select Men's Doubles category
  await page.click('nav button[data-tab="categories"]');
  await page.click('#new-category');
  await expect(page.locator('#category-form')).toBeVisible();
  await page.fill('#category-name', "Men's Doubles");
  await page.selectOption('#category-type', 'doubles');
  await page.click('#save-category');
  await expect(page.locator('#category-list')).toContainText("Men's Doubles");
  await page.click('button[data-category-action="select"]');
  await expect(page.locator('#participant-context')).toContainText("Men's Doubles");

  // 3. Add 28 unique players
  await page.click('nav button[data-tab="participants"]');

  for (let i = 1; i <= 28; i++) {
    const playerNumber = String(i).padStart(2, '0');
    await page.click('#add-player');
    await expect(page.locator('#player-form')).toBeVisible();
    await page.fill('#player-name', `E2E Player ${playerNumber}`);
    await page.click('form#player-form button[type="submit"]');
    await expect(page.locator('#player-list')).toContainText(`E2E Player ${playerNumber}`);
  }

  // 4. Create 14 teams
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

  // 5. Verify 14 teams, each with exactly 2 players, all 28 players used once
  const teamItems = page.locator('#team-list .list-item');
  await expect(teamItems).toHaveCount(14);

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
  const expectedPlayers = [];
  for (let i = 1; i <= 28; i++) {
    expectedPlayers.push(`E2E Player ${String(i).padStart(2, '0')}`);
  }
  expect(allPlayerNames.sort()).toEqual(expectedPlayers.sort());

  // 6. Open Groups tab, configure groups
  await page.click('nav button[data-tab="groups"]');
  await expect(page.locator('#group-context')).toContainText("Men's Doubles");
  await page.fill('#group-count', '2');
  await page.fill('#group-size', '7');
  await page.selectOption('#group-allocation-method', 'manual');
  await page.click('#group-config-form button[type="submit"]');
  await expect(page.locator('#group-list')).toContainText('Group A');
  await expect(page.locator('#group-list')).toContainText('Group B');

  // 7. Manually assign teams to groups: Team 01-07 -> Group A, Team 08-14 -> Group B
  const assignmentSelects = page.locator('#group-assignment-list select');
  await expect(assignmentSelects).toHaveCount(14);
  for (let i = 0; i < 14; i++) {
    const groupValue = i < 7 ? 'group_1' : 'group_2';
    await assignmentSelects.nth(i).selectOption(groupValue);
  }
  await page.click('#group-assignment-form button[type="submit"]');

  // 8. Approve groups
  await page.click('#approve-groups');
  await expect(page.locator('#group-approval-status')).toHaveText('Groups approved');

  // 9. Verify group allocation
  const groupList = page.locator('#group-list');
  await expect(groupList.locator('.list-item')).toHaveCount(2);
  const groupItems = groupList.locator('.list-item');
  const groupA = groupItems.filter({ hasText: 'Group A' });
  const groupB = groupItems.filter({ hasText: 'Group B' });
  await expect(groupA).toHaveCount(1);
  await expect(groupB).toHaveCount(1);
  await expect(groupA).toContainText('7 / 7 entrants');
  await expect(groupB).toContainText('7 / 7 entrants');

  // Verify no cross-group contamination
  for (let i = 8; i <= 14; i++) {
    const teamNumber = String(i).padStart(2, '0');
    await expect(groupA).not.toContainText(`E2E Team ${teamNumber}`);
  }
  for (let i = 1; i <= 7; i++) {
    const teamNumber = String(i).padStart(2, '0');
    await expect(groupB).not.toContainText(`E2E Team ${teamNumber}`);
  }

  // 10. Generate fixtures: navigate to Fixtures tab, set round-robin single, submit
  await page.click('nav button[data-tab="fixtures"]');
  await expect(page.locator('#fixture-context')).toContainText("Men's Doubles");
  await page.selectOption('#round-robin-type', 'single');
  await page.click('#fixture-config-form button[type="submit"]');
  await expect(page.locator('#fixture-list')).toContainText('Group A');
  await expect(page.locator('#fixture-list')).toContainText('Group B');

  const fixtureList = page.locator('#fixture-list');
  const fixtureGroupItems = fixtureList.locator('.list-item');
  await expect(fixtureGroupItems).toHaveCount(2);

  const groupAFixtures = fixtureGroupItems.filter({ hasText: 'Group A' });
  const groupBFixtures = fixtureGroupItems.filter({ hasText: 'Group B' });

  // Each group has 21 matches
  await expect(groupAFixtures.locator('.match-editor')).toHaveCount(21);
  await expect(groupBFixtures.locator('.match-editor')).toHaveCount(21);
  await expect(fixtureList.locator('.match-editor')).toHaveCount(42);

  // Verify each team plays 6 matches within its own group, no cross-group or duplicates
  const verifyGroupFixtures = async (groupLocator, expectedTeams) => {
    const matchTitles = await groupLocator.locator('.match-editor h4').allInnerTexts();
    const pairings = matchTitles.map(t => t.replace(/^Match \d+: /, ''));
    const unique = new Set(pairings);
    expect(unique.size).toBe(21);
    const counts = {};
    for (const pairing of pairings) {
      const [a, b] = pairing.split(' vs ');
      counts[a] = (counts[a] || 0) + 1;
      counts[b] = (counts[b] || 0) + 1;
      expect(expectedTeams.includes(a)).toBe(true);
      expect(expectedTeams.includes(b)).toBe(true);
    }
    expect(Object.values(counts).every(c => c === 6)).toBe(true);
  };

  const groupATeams = [];
  const groupBTeams = [];
  for (let i = 1; i <= 14; i++) {
    const teamNumber = String(i).padStart(2, '0');
    const name = `E2E Team ${teamNumber}`;
    if (i <= 7) groupATeams.push(name);
    else groupBTeams.push(name);
  }

  await verifyGroupFixtures(groupAFixtures, groupATeams);
  await verifyGroupFixtures(groupBFixtures, groupBTeams);
});

test("Men's Doubles: score group-stage matches and recalculate standings", async ({ page }) => {
  const tournamentName = "E2E Group Scoring Test";
  const categoryName = "Men's Doubles";
  const teamNames = Array.from({ length: 14 }, (_, index) =>
    `E2E Score Team ${String(index + 1).padStart(2, "0")}`
  );

  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("Badminton Tournament Manager");
  await expect(page.locator("#sync-status")).toBeVisible();

  await page.click('nav button[data-tab="tournaments"]');
  await page.click("#new-tournament");
  await expect(page.locator("#tournament-form")).toBeVisible();
  await page.fill("#tournament-name", tournamentName);
  await page.fill("#tournament-start", "2027-01-01");
  await page.fill("#tournament-end", "2027-12-31");
  await page.selectOption("#tournament-status", "draft");
  await page.click("#save-tournament");
  await expect(page.locator("#tournament-list")).toContainText(tournamentName);

  await page.click('nav button[data-tab="categories"]');
  await page.click("#new-category");
  await expect(page.locator("#category-form")).toBeVisible();
  await page.fill("#category-name", categoryName);
  await page.selectOption("#category-type", "doubles");
  await page.click("#save-category");
  await expect(page.locator("#category-list")).toContainText(categoryName);
  await page.click('button[data-category-action="select"]');
  await expect(page.locator("#participant-context")).toContainText(categoryName);

  await page.click('nav button[data-tab="participants"]');
  for (let index = 1; index <= 28; index += 1) {
    const playerName = `E2E Score Player ${String(index).padStart(2, "0")}`;
    await page.click("#add-player");
    await expect(page.locator("#player-form")).toBeVisible();
    await page.fill("#player-name", playerName);
    await page.click('form#player-form button[type="submit"]');
    await expect(page.locator("#player-list")).toContainText(playerName);
  }

  for (let index = 0; index < teamNames.length; index += 1) {
    await page.click("#add-team");
    await expect(page.locator("#team-form")).toBeVisible();
    await page.fill("#team-name", teamNames[index]);
    await page.selectOption("#team-player-1", {
      label: `E2E Score Player ${String(index * 2 + 1).padStart(2, "0")}`
    });
    await page.selectOption("#team-player-2", {
      label: `E2E Score Player ${String(index * 2 + 2).padStart(2, "0")}`
    });
    await page.click('form#team-form button[type="submit"]');
    await expect(page.locator("#team-list")).toContainText(teamNames[index]);
  }
  await expect(page.locator("#team-list .list-item")).toHaveCount(14);

  await page.click('nav button[data-tab="groups"]');
  await page.fill("#group-count", "2");
  await page.fill("#group-size", "7");
  await page.selectOption("#group-allocation-method", "manual");
  await page.click("#group-config-form button[type='submit']");
  await expect(page.locator("#group-list")).toContainText("Group A");
  await expect(page.locator("#group-list")).toContainText("Group B");

  const assignments = page.locator("#group-assignment-list select");
  await expect(assignments).toHaveCount(14);
  for (let index = 0; index < 14; index += 1) {
    await assignments.nth(index).selectOption(index < 7 ? "group_1" : "group_2");
  }
  await page.click("#group-assignment-form button[type='submit']");
  await page.click("#approve-groups");
  await expect(page.locator("#group-approval-status")).toHaveText("Groups approved");

  await page.click('nav button[data-tab="fixtures"]');
  await page.selectOption("#round-robin-type", "single");
  await page.click("#fixture-config-form button[type='submit']");
  await expect(page.locator("#fixture-list .match-editor")).toHaveCount(42);

  const findMatch = async (groupName, teamA, teamB) => {
    const group = page.locator("#fixture-list .list-item").filter({ hasText: groupName });
    await expect(group).toHaveCount(1);
    const matches = [];
    for (const row of await group.locator(".match-editor").all()) {
      const heading = await row.locator("h4").innerText();
      const [first, second] = heading.replace(/^Match \d+: /, "").split(" vs ");
      if ((first === teamA && second === teamB) || (first === teamB && second === teamA)) {
        matches.push({ row, first, second });
      }
    }
    expect(matches).toHaveLength(1);
    const matchId = await matches[0].row.getAttribute("data-match-id");
    expect(matchId).toBeTruthy();
    return { ...matches[0], matchId };
  };

  const expectedSummary = (first, winner, loserScores) => {
    const firstWins = first === winner;
    const loserPoints = loserScores.reduce((total, score) => total + score, 0);
    const firstPoints = firstWins ? 42 : loserPoints;
    const secondPoints = firstWins ? loserPoints : 42;
    return `Match winner: ${winner} · Games ${firstWins ? "2-0" : "0-2"} · Points ${firstPoints}-${secondPoints}`;
  };

  const enterResult = async (groupName, teamA, teamB, winner, loserScores) => {
    const match = await findMatch(groupName, teamA, teamB);
    for (let index = 0; index < loserScores.length; index += 1) {
      const firstWins = match.first === winner;
      const firstScore = firstWins ? 21 : loserScores[index];
      const secondScore = firstWins ? loserScores[index] : 21;
      await match.row.locator(`[data-game-index="${index}"][data-game-side="1"]`).fill(String(firstScore));
      await match.row.locator(`[data-game-index="${index}"][data-game-side="2"]`).fill(String(secondScore));
      await match.row.locator('button[data-match-action="save"]').click();
      if (index < loserScores.length - 1) {
        await expect(match.row.locator(".match-summary")).toContainText("Match in progress");
      }
    }
    await expect(match.row.locator(".match-summary")).toHaveText(
      expectedSummary(match.first, winner, loserScores)
    );
    return match;
  };

  const emptyStanding = (rank, name) => ({
    rank,
    name,
    played: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    matchPoints: 0,
    gamesWon: 0,
    gamesLost: 0,
    gameDifference: 0,
    pointsFor: 0,
    pointsAgainst: 0,
    pointDifference: 0
  });

  const readStandings = async (groupName) => {
    const group = page.locator("#standings-list .standings-group").filter({ hasText: groupName });
    await expect(group).toHaveCount(1);
    const rows = [];
    for (const row of await group.locator("tbody tr").all()) {
      const cells = await row.locator("td").allInnerTexts();
      rows.push({
        rank: Number(cells[0]),
        name: cells[1],
        played: Number(cells[2]),
        wins: Number(cells[3]),
        draws: Number(cells[4]),
        losses: Number(cells[5]),
        matchPoints: Number(cells[6]),
        gamesWon: Number(cells[7]),
        gamesLost: Number(cells[8]),
        gameDifference: Number(cells[9]),
        pointsFor: Number(cells[10]),
        pointsAgainst: Number(cells[11]),
        pointDifference: Number(cells[12])
      });
    }
    return rows;
  };

  await enterResult("Group A", teamNames[0], teamNames[1], teamNames[0], [18, 17]);
  await enterResult("Group A", teamNames[0], teamNames[2], teamNames[0], [15, 19]);
  await enterResult("Group A", teamNames[1], teamNames[2], teamNames[2], [10, 11]);

  await page.click('nav button[data-tab="standings"]');
  await expect(page.locator("#standings-context")).toContainText(`${tournamentName} / ${categoryName}`);
  await expect(page.locator("#game-points-to-win")).toHaveValue("21");
  await expect(page.locator("#games-per-match")).toHaveValue("3");
  await expect(page.locator("#winning-margin")).toHaveValue("2");
  await expect(page.locator("#maximum-points")).toHaveValue("30");
  await expect(page.locator("#win-points")).toHaveValue("2");
  await expect(page.locator("#draw-points")).toHaveValue("0");
  await expect(page.locator("#loss-points")).toHaveValue("0");
  await expect(page.locator("#tie-breaker-1")).toHaveValue("matchPoints");
  await expect(page.locator("#tie-breaker-2")).toHaveValue("matchWins");
  await expect(page.locator("#tie-breaker-3")).toHaveValue("gameDifference");
  await expect(page.locator("#tie-breaker-4")).toHaveValue("pointDifference");
  await expect(page.locator("#tie-breaker-5")).toHaveValue("pointsScored");

  const initialGroupAStandings = [
    { ...emptyStanding(1, teamNames[0]), played: 2, wins: 2, matchPoints: 4, gamesWon: 4, gameDifference: 4, pointsFor: 84, pointsAgainst: 69, pointDifference: 15 },
    { ...emptyStanding(2, teamNames[2]), played: 2, wins: 1, losses: 1, matchPoints: 2, gamesWon: 2, gamesLost: 2, pointsFor: 76, pointsAgainst: 63, pointDifference: 13 },
    ...teamNames.slice(3, 7).map((name, index) => emptyStanding(index + 3, name)),
    { ...emptyStanding(7, teamNames[1]), played: 2, losses: 2, gamesLost: 4, gameDifference: -4, pointsFor: 56, pointsAgainst: 84, pointDifference: -28 }
  ];
  const initialGroupBStandings = teamNames.slice(7).map((name, index) => emptyStanding(index + 1, name));
  expect(await readStandings("Group A")).toEqual(initialGroupAStandings);
  expect(await readStandings("Group B")).toEqual(initialGroupBStandings);

  await page.click('nav button[data-tab="fixtures"]');
  const invalidCases = [
    { first: "-1", second: "18", error: "Game scores must be non-negative whole numbers." },
    { first: "21.5", second: "18", error: "Game scores must be non-negative whole numbers." },
    { first: "21", second: "", error: "Enter both scores for game 1." },
    { first: "30", second: "30", error: "A game cannot end tied at the maximum-point cap." }
  ];
  for (const invalidCase of invalidCases) {
    const match = await findMatch("Group A", teamNames[3], teamNames[4]);
    await match.row.locator('[data-game-index="0"][data-game-side="1"]').fill(invalidCase.first);
    await match.row.locator('[data-game-index="0"][data-game-side="2"]').fill(invalidCase.second);
    await match.row.locator('button[data-match-action="save"]').click();
    await expect(match.row.locator(".match-error")).toHaveText(invalidCase.error);
    await expect(match.row.locator(".match-summary")).toHaveText("Not started · Games 0-0 · Points 0-0");

    await page.click('nav button[data-tab="standings"]');
    expect(await readStandings("Group A")).toEqual(initialGroupAStandings);
    expect(await readStandings("Group B")).toEqual(initialGroupBStandings);
    await page.click('nav button[data-tab="fixtures"]');
  }

  const editedMatchBefore = await findMatch("Group A", teamNames[0], teamNames[1]);
  const originalMatchId = editedMatchBefore.matchId;
  for (let index = 0; index < 2; index += 1) {
    const firstWins = editedMatchBefore.first === teamNames[1];
    const firstScore = firstWins ? 21 : [18, 17][index];
    const secondScore = firstWins ? [18, 17][index] : 21;
    await editedMatchBefore.row.locator(`[data-game-index="${index}"][data-game-side="1"]`).fill(String(firstScore));
    await editedMatchBefore.row.locator(`[data-game-index="${index}"][data-game-side="2"]`).fill(String(secondScore));
  }
  await editedMatchBefore.row.locator('button[data-match-action="save"]').click();
  await expect(editedMatchBefore.row.locator(".match-summary")).toHaveText(
    expectedSummary(editedMatchBefore.first, teamNames[1], [18, 17])
  );
  await expect(page.locator("#fixture-list .match-editor")).toHaveCount(42);
  const editedMatchAfter = await findMatch("Group A", teamNames[0], teamNames[1]);
  expect(editedMatchAfter.matchId).toBe(originalMatchId);

  await page.click('nav button[data-tab="standings"]');
  const updatedGroupAStandings = [
    { ...emptyStanding(1, teamNames[2]), played: 2, wins: 1, losses: 1, matchPoints: 2, gamesWon: 2, gamesLost: 2, pointsFor: 76, pointsAgainst: 63, pointDifference: 13 },
    { ...emptyStanding(2, teamNames[0]), played: 2, wins: 1, losses: 1, matchPoints: 2, gamesWon: 2, gamesLost: 2, pointsFor: 77, pointsAgainst: 76, pointDifference: 1 },
    { ...emptyStanding(3, teamNames[1]), played: 2, wins: 1, losses: 1, matchPoints: 2, gamesWon: 2, gamesLost: 2, pointsFor: 63, pointsAgainst: 77, pointDifference: -14 },
    ...teamNames.slice(3, 7).map((name, index) => emptyStanding(index + 4, name))
  ];
  expect(await readStandings("Group A")).toEqual(updatedGroupAStandings);
  expect(await readStandings("Group B")).toEqual(initialGroupBStandings);
});

const configurableScoringCases = [
  { label: "A", gamesPerMatch: 1, pointsToWin: 15 },
  { label: "B", gamesPerMatch: 1, pointsToWin: 21 },
  { label: "C", gamesPerMatch: 3, pointsToWin: 15 },
  { label: "D", gamesPerMatch: 3, pointsToWin: 21 }
];

async function createScoringTournament(page, scoringCase, tournamentName) {
  const teamNames = ["Team A", "Team B", "Team C"].map((name) =>
    `E2E ${scoringCase.label} ${name}`
  );
  const categoryName = "Men's Doubles";

  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("Badminton Tournament Manager");
  await expect(page.locator("#sync-status")).toBeVisible();
  await page.click('nav button[data-tab="tournaments"]');
  await page.click("#new-tournament");
  await page.fill("#tournament-name", tournamentName);
  await page.fill("#tournament-start", "2027-01-01");
  await page.fill("#tournament-end", "2027-12-31");
  await page.selectOption("#tournament-status", "draft");
  await page.click("#save-tournament");
  await expect(page.locator("#tournament-list")).toContainText(tournamentName);

  await page.click('nav button[data-tab="categories"]');
  await page.click("#new-category");
  await page.fill("#category-name", categoryName);
  await page.selectOption("#category-type", "doubles");
  await page.click("#save-category");
  await page.click('button[data-category-action="select"]');
  await expect(page.locator("#participant-context")).toContainText(categoryName);

  await page.click('nav button[data-tab="participants"]');
  for (let index = 0; index < 6; index += 1) {
    const playerName = `E2E ${scoringCase.label} Player ${String(index + 1).padStart(2, "0")}`;
    await page.click("#add-player");
    await page.fill("#player-name", playerName);
    await page.click('form#player-form button[type="submit"]');
    await expect(page.locator("#player-list")).toContainText(playerName);
  }
  for (let index = 0; index < teamNames.length; index += 1) {
    await page.click("#add-team");
    await page.fill("#team-name", teamNames[index]);
    await page.selectOption("#team-player-1", {
      label: `E2E ${scoringCase.label} Player ${String(index * 2 + 1).padStart(2, "0")}`
    });
    await page.selectOption("#team-player-2", {
      label: `E2E ${scoringCase.label} Player ${String(index * 2 + 2).padStart(2, "0")}`
    });
    await page.click('form#team-form button[type="submit"]');
    await expect(page.locator("#team-list")).toContainText(teamNames[index]);
  }

  await page.click('nav button[data-tab="groups"]');
  await page.fill("#group-count", "1");
  await page.fill("#group-size", "3");
  await page.selectOption("#group-allocation-method", "manual");
  await page.click("#group-config-form button[type='submit']");
  const assignments = page.locator("#group-assignment-list select");
  await expect(assignments).toHaveCount(3);
  for (const assignment of await assignments.all()) {
    await assignment.selectOption("group_1");
  }
  await page.click("#group-assignment-form button[type='submit']");
  await page.click("#approve-groups");
  await expect(page.locator("#group-approval-status")).toHaveText("Groups approved");

  await page.click('nav button[data-tab="standings"]');
  await page.fill("#game-points-to-win", String(scoringCase.pointsToWin));
  await page.selectOption("#games-per-match", String(scoringCase.gamesPerMatch));
  await page.fill("#winning-margin", "2");
  await page.fill("#maximum-points", "30");
  await page.click('#scoring-form button[type="submit"]');
  await expect(page.locator("#game-points-to-win")).toHaveValue(String(scoringCase.pointsToWin));
  await expect(page.locator("#games-per-match")).toHaveValue(String(scoringCase.gamesPerMatch));

  await page.click('nav button[data-tab="fixtures"]');
  await page.selectOption("#round-robin-type", "single");
  await page.click("#fixture-config-form button[type='submit']");
  await expect(page.locator("#fixture-list .match-editor")).toHaveCount(3);
  for (const row of await page.locator("#fixture-list .match-editor").all()) {
    await expect(row.locator(".game-score-row")).toHaveCount(scoringCase.gamesPerMatch);
  }
  return { teamNames, categoryName };
}

async function findScoringMatch(page, teamA, teamB) {
  const matches = [];
  for (const row of await page.locator("#fixture-list .match-editor").all()) {
    const [first, second] = (await row.locator("h4").innerText())
      .replace(/^Match \d+: /, "")
      .split(" vs ");
    if ((first === teamA && second === teamB) || (first === teamB && second === teamA)) {
      matches.push({ row, first, second });
    }
  }
  expect(matches).toHaveLength(1);
  return matches[0];
}

async function saveScoringGames(page, teamA, teamB, games) {
  for (let index = 0; index < games.length; index += 1) {
    const match = await findScoringMatch(page, teamA, teamB);
    const scores = match.first === teamA
      ? games[index]
      : { a: games[index].b, b: games[index].a };
    const firstScore = match.row.locator(`[data-game-index="${index}"][data-game-side="1"]`);
    const secondScore = match.row.locator(`[data-game-index="${index}"][data-game-side="2"]`);
    await expect(firstScore).toBeEnabled();
    await expect(secondScore).toBeEnabled();
    await firstScore.fill(String(scores.a));
    await secondScore.fill(String(scores.b));
    await match.row.locator('button[data-match-action="save"]').click();
  }
  return await findScoringMatch(page, teamA, teamB);
}

async function readScoringStandings(page) {
  const group = page.locator("#standings-list .standings-group").filter({ hasText: "Group A" });
  await expect(group).toHaveCount(1);
  const rows = [];
  for (const row of await group.locator("tbody tr").all()) {
    const cells = await row.locator("td").allInnerTexts();
    rows.push({
      rank: Number(cells[0]),
      name: cells[1],
      played: Number(cells[2]),
      wins: Number(cells[3]),
      draws: Number(cells[4]),
      losses: Number(cells[5]),
      matchPoints: Number(cells[6]),
      gamesWon: Number(cells[7]),
      gamesLost: Number(cells[8]),
      gameDifference: Number(cells[9]),
      pointsFor: Number(cells[10]),
      pointsAgainst: Number(cells[11]),
      pointDifference: Number(cells[12])
    });
  }
  return rows;
}

function calculateExpectedScoringStandings(teamNames, records, scoringCase) {
  const stats = Object.fromEntries(teamNames.map((name) => [name, {
    name,
    played: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    matchPoints: 0,
    gamesWon: 0,
    gamesLost: 0,
    pointsFor: 0,
    pointsAgainst: 0
  }]));
  const gamesToWin = Math.floor(scoringCase.gamesPerMatch / 2) + 1;

  for (const record of records) {
    const gameWins = [0, 0];
    for (const game of record.games) {
      stats[record.teams[0]].pointsFor += game.a;
      stats[record.teams[0]].pointsAgainst += game.b;
      stats[record.teams[1]].pointsFor += game.b;
      stats[record.teams[1]].pointsAgainst += game.a;
      const difference = Math.abs(game.a - game.b);
      const winner = Math.max(game.a, game.b) === 30
        || (Math.max(game.a, game.b) >= scoringCase.pointsToWin && difference >= 2)
        ? game.a > game.b ? 0 : 1
        : null;
      if (winner !== null) gameWins[winner] += 1;
    }
    const winnerIndex = gameWins[0] >= gamesToWin ? 0 : gameWins[1] >= gamesToWin ? 1 : null;
    expect(winnerIndex).not.toBeNull();
    const first = stats[record.teams[0]];
    const second = stats[record.teams[1]];
    first.played += 1;
    second.played += 1;
    first.gamesWon += gameWins[0];
    first.gamesLost += gameWins[1];
    second.gamesWon += gameWins[1];
    second.gamesLost += gameWins[0];
    if (winnerIndex === 0) {
      first.wins += 1;
      second.losses += 1;
      first.matchPoints += 2;
    } else {
      second.wins += 1;
      first.losses += 1;
      second.matchPoints += 2;
    }
  }

  const standings = Object.values(stats).map((entry) => ({
    ...entry,
    gameDifference: entry.gamesWon - entry.gamesLost,
    pointDifference: entry.pointsFor - entry.pointsAgainst
  })).sort((left, right) =>
    right.matchPoints - left.matchPoints
    || right.wins - left.wins
    || right.gameDifference - left.gameDifference
    || right.pointDifference - left.pointDifference
    || right.pointsFor - left.pointsFor
    || left.name.localeCompare(right.name)
  );
  return standings.map((entry, index) => ({ rank: index + 1, draws: 0, ...entry }));
}

for (const scoringCase of configurableScoringCases) {
  test(`Scoring ${scoringCase.label}: ${scoringCase.gamesPerMatch} game(s) to ${scoringCase.pointsToWin}`, async ({ page }) => {
    const tournamentName = `E2E Configurable Scoring ${scoringCase.label}`;
    const { teamNames } = await createScoringTournament(page, scoringCase, tournamentName);
    const [teamA, teamB, teamC] = teamNames;
    const target = scoringCase.pointsToWin;
    const records = [];

    const firstGame = scoringCase.gamesPerMatch === 1
      ? [{ a: target - 1, b: target - 1 }]
      : [{ a: target, b: target - 2 }];
    let match = await saveScoringGames(page, teamA, teamB, firstGame);
    await expect(match.row.locator(".match-summary")).toContainText("Match in progress");
    await page.click('nav button[data-tab="standings"]');
    expect(await readScoringStandings(page)).toEqual(
      calculateExpectedScoringStandings(teamNames, records, scoringCase)
    );
    await page.click('nav button[data-tab="fixtures"]');

    const deuceGames = scoringCase.gamesPerMatch === 1
      ? [{ a: target + 1, b: target - 1 }]
      : [
        { a: target, b: target - 2 },
        { a: target - 1, b: target - 1 }
      ];
    match = await saveScoringGames(page, teamA, teamB, deuceGames);
      if (scoringCase.gamesPerMatch === 3) {
        await expect(match.row.locator(".match-summary")).toContainText("Match in progress");
      } else {
        const teamAIsFirst = match.first === teamA;
        const expectedGames = teamAIsFirst ? "1-0" : "0-1";
        const expectedPoints = teamAIsFirst
          ? `${target + 1}-${target - 1}`
          : `${target - 1}-${target + 1}`;
        await expect(match.row.locator(".match-summary")).toHaveText(
          `Match winner: ${teamA} · Games ${expectedGames} · Points ${expectedPoints}`
        );
      }
    if (scoringCase.gamesPerMatch === 3) {
      const finishedDeuce = await saveScoringGames(page, teamA, teamB, [
        { a: target, b: target - 2 },
        { a: target + 1, b: target - 1 }
      ]);
      await expect(finishedDeuce.row.locator(".match-summary")).toContainText(`Match winner: ${teamA}`);
      records.push({ teams: [teamA, teamB], games: [
        { a: target, b: target - 2 },
        { a: target + 1, b: target - 1 }
      ] });
    } else {
      await expect(match.row.locator(".match-summary")).toContainText(`Match winner: ${teamA}`);
      records.push({ teams: [teamA, teamB], games: deuceGames });
    }

    await page.click('nav button[data-tab="standings"]');
    expect(await readScoringStandings(page)).toEqual(
      calculateExpectedScoringStandings(teamNames, records, scoringCase)
    );
    await page.click('nav button[data-tab="fixtures"]');

    const invalidCases = [
      { first: "-1", second: String(target - 2), error: "Game scores must be non-negative whole numbers." },
      { first: `${target - 0.5}`, second: String(target - 2), error: "Game scores must be non-negative whole numbers." },
      { first: String(target), second: "", error: "Enter both scores for game 1." },
      { first: "31", second: "29", error: "Game scores cannot exceed the 30-point cap." }
    ];
    for (const invalidCase of invalidCases) {
      match = await findScoringMatch(page, teamB, teamC);
      await match.row.locator('[data-game-index="0"][data-game-side="1"]').fill(invalidCase.first);
      await match.row.locator('[data-game-index="0"][data-game-side="2"]').fill(invalidCase.second);
      await match.row.locator('button[data-match-action="save"]').click();
      await expect(match.row.locator(".match-error")).toHaveText(invalidCase.error);
      await expect(match.row.locator(".match-summary")).toHaveText("Not started · Games 0-0 · Points 0-0");
      await page.click('nav button[data-tab="standings"]');
      expect(await readScoringStandings(page)).toEqual(
        calculateExpectedScoringStandings(teamNames, records, scoringCase)
      );
      await page.click('nav button[data-tab="fixtures"]');
    }

    const cappedGames = scoringCase.gamesPerMatch === 1
      ? [{ a: 30, b: 29 }]
      : [{ a: 30, b: 29 }, { a: target, b: target - 2 }];
    match = await saveScoringGames(page, teamB, teamC, cappedGames);
    await expect(match.row.locator(".match-summary")).toContainText(`Match winner: ${teamB}`);
    records.push({ teams: [teamB, teamC], games: cappedGames });

    const ordinaryGames = Array.from({ length: scoringCase.gamesPerMatch === 1 ? 1 : 2 }, () => ({
      a: target,
      b: target - 2
    }));
    match = await saveScoringGames(page, teamA, teamC, ordinaryGames);
    await expect(match.row.locator(".match-summary")).toContainText(`Match winner: ${teamA}`);
    records.push({ teams: [teamA, teamC], games: ordinaryGames });

    await page.click('nav button[data-tab="standings"]');
    const initialStandings = calculateExpectedScoringStandings(teamNames, records, scoringCase);
    expect(await readScoringStandings(page)).toEqual(initialStandings);
    await page.click('nav button[data-tab="fixtures"]');
    await expect(page.locator("#fixture-list .match-editor")).toHaveCount(3);

    const replacementGames = scoringCase.gamesPerMatch === 1
      ? [{ a: target - 1, b: target + 1 }]
      : [
        { a: target - 2, b: target },
        { a: target - 1, b: target + 1 }
      ];
    match = await saveScoringGames(page, teamA, teamB, replacementGames);
    await expect(match.row.locator(".match-summary")).toContainText(`Match winner: ${teamB}`);
    records[0] = { teams: [teamA, teamB], games: replacementGames };
    await expect(page.locator("#fixture-list .match-editor")).toHaveCount(3);
    await page.click('nav button[data-tab="standings"]');
    expect(await readScoringStandings(page)).toEqual(
      calculateExpectedScoringStandings(teamNames, records, scoringCase)
    );
  });
}

test("Scoring settings stay isolated between tournaments", async ({ page }) => {
  const firstCase = { label: "Isolation A", gamesPerMatch: 1, pointsToWin: 15 };
  const secondCase = { label: "Isolation B", gamesPerMatch: 3, pointsToWin: 21 };
  const createTournamentAndCategory = async (name, scoringCase) => {
    await page.click('nav button[data-tab="tournaments"]');
    await page.click("#new-tournament");
    await page.fill("#tournament-name", name);
    await page.fill("#tournament-start", "2027-01-01");
    await page.fill("#tournament-end", "2027-12-31");
    await page.selectOption("#tournament-status", "draft");
    await page.click("#save-tournament");
    await page.click('nav button[data-tab="categories"]');
    await page.click("#new-category");
    await page.fill("#category-name", "Men's Doubles");
    await page.selectOption("#category-type", "doubles");
    await page.click("#save-category");
    await page.click('button[data-category-action="select"]');
    await page.click('nav button[data-tab="standings"]');
    await page.fill("#game-points-to-win", String(scoringCase.pointsToWin));
    await page.selectOption("#games-per-match", String(scoringCase.gamesPerMatch));
    await page.click('#scoring-form button[type="submit"]');
  };
  const selectTournamentCategory = async (name) => {
    await page.click('nav button[data-tab="tournaments"]');
    const item = page.locator("#tournament-list .list-item").filter({ hasText: name });
    await item.locator('button[data-action="select"]').click();
    await page.click('nav button[data-tab="categories"]');
    await page.locator("#category-list .list-item")
      .filter({ hasText: "Men's Doubles" })
      .locator('button[data-category-action="select"]').click();
    await page.click('nav button[data-tab="standings"]');
  };

  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("Badminton Tournament Manager");
  await createTournamentAndCategory("E2E Scoring Isolation A", firstCase);
  await createTournamentAndCategory("E2E Scoring Isolation B", secondCase);

  await selectTournamentCategory("E2E Scoring Isolation A");
  await expect(page.locator("#game-points-to-win")).toHaveValue("15");
  await expect(page.locator("#games-per-match")).toHaveValue("1");
  await selectTournamentCategory("E2E Scoring Isolation B");
  await expect(page.locator("#game-points-to-win")).toHaveValue("21");
  await expect(page.locator("#games-per-match")).toHaveValue("3");
  await selectTournamentCategory("E2E Scoring Isolation A");
  await expect(page.locator("#game-points-to-win")).toHaveValue("15");
  await expect(page.locator("#games-per-match")).toHaveValue("1");
});

test("Persistence: tournament data, results and standings survive browser reloads", async ({ page }) => {
  const runId = Date.now().toString(36);
  const tournamentName = `E2E Reload Persistence ${runId}`;
  const categoryName = "Men's Doubles";
  const teamNames = Array.from({ length: 14 }, (_, index) =>
    `Reload ${runId} Team ${String(index + 1).padStart(2, "0")}`
  );
  const playerNames = Array.from({ length: 28 }, (_, index) =>
    `Reload ${runId} Player ${String(index + 1).padStart(2, "0")}`
  );
  const scoringCase = { gamesPerMatch: 3, pointsToWin: 15 };
  const winningGames = [{ a: 15, b: 13 }, { a: 15, b: 12 }];
  const results = [
    { group: "Group A", teamA: teamNames[0], teamB: teamNames[1], games: winningGames },
    { group: "Group A", teamA: teamNames[0], teamB: teamNames[2], games: winningGames },
    { group: "Group A", teamA: teamNames[1], teamB: teamNames[2], games: winningGames },
    { group: "Group B", teamA: teamNames[7], teamB: teamNames[8], games: winningGames },
    { group: "Group B", teamA: teamNames[7], teamB: teamNames[9], games: winningGames },
    { group: "Group B", teamA: teamNames[8], teamB: teamNames[9], games: winningGames }
  ];
  const groupATeams = teamNames.slice(0, 7);
  const groupBTeams = teamNames.slice(7);
  const recordsFor = (group) => results
    .filter((result) => result.group === group)
    .map((result) => ({ teams: [result.teamA, result.teamB], games: result.games }));

  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("Badminton Tournament Manager");
  await expect(page.locator("#sync-status")).toBeVisible();
  await page.click('nav button[data-tab="tournaments"]');
  await page.click("#new-tournament");
  await page.fill("#tournament-name", tournamentName);
  await page.fill("#tournament-start", "2027-01-01");
  await page.fill("#tournament-end", "2027-12-31");
  await page.selectOption("#tournament-status", "draft");
  await page.click("#save-tournament");
  await expect(page.locator("#tournament-list")).toContainText(tournamentName);

  await page.click('nav button[data-tab="categories"]');
  await page.click("#new-category");
  await page.fill("#category-name", categoryName);
  await page.selectOption("#category-type", "doubles");
  await page.click("#save-category");
  await page.click('button[data-category-action="select"]');
  await expect(page.locator("#participant-context")).toContainText(categoryName);

  await page.click('nav button[data-tab="standings"]');
  await page.fill("#game-points-to-win", String(scoringCase.pointsToWin));
  await page.selectOption("#games-per-match", String(scoringCase.gamesPerMatch));
  await page.fill("#winning-margin", "2");
  await page.fill("#maximum-points", "30");
  await page.click('#scoring-form button[type="submit"]');

  await page.click('nav button[data-tab="participants"]');
  for (let index = 0; index < playerNames.length; index += 1) {
    await page.click("#add-player");
    await page.fill("#player-name", playerNames[index]);
    await page.click('form#player-form button[type="submit"]');
    await expect(page.locator("#player-list")).toContainText(playerNames[index]);
  }
  for (let index = 0; index < teamNames.length; index += 1) {
    await page.click("#add-team");
    await page.fill("#team-name", teamNames[index]);
    await page.selectOption("#team-player-1", { label: playerNames[index * 2] });
    await page.selectOption("#team-player-2", { label: playerNames[index * 2 + 1] });
    await page.click('form#team-form button[type="submit"]');
    await expect(page.locator("#team-list")).toContainText(teamNames[index]);
  }

  await page.click('nav button[data-tab="groups"]');
  await page.fill("#group-count", "2");
  await page.fill("#group-size", "7");
  await page.selectOption("#group-allocation-method", "manual");
  await page.click("#group-config-form button[type='submit']");
  const assignments = page.locator("#group-assignment-list select");
  await expect(assignments).toHaveCount(14);
  for (let index = 0; index < 14; index += 1) {
    await assignments.nth(index).selectOption(index < 7 ? "group_1" : "group_2");
  }
  await page.click("#group-assignment-form button[type='submit']");
  await page.click("#approve-groups");
  await expect(page.locator("#group-approval-status")).toHaveText("Groups approved");

  await page.click('nav button[data-tab="fixtures"]');
  await page.selectOption("#round-robin-type", "single");
  await page.click("#fixture-config-form button[type='submit']");
  await expect(page.locator("#fixture-list .match-editor")).toHaveCount(42);
  for (const result of results) {
    const match = await saveScoringGames(page, result.teamA, result.teamB, result.games);
    await expect(match.row.locator(".match-summary")).toContainText(`Match winner: ${result.teamA}`);
  }
  await expect(page.locator("#sync-status")).toContainText("Saved on this device at");

  const readGroupStandings = async (groupName) => {
    const group = page.locator("#standings-list .standings-group").filter({ hasText: groupName });
    await expect(group).toHaveCount(1);
    const rows = [];
    for (const row of await group.locator("tbody tr").all()) {
      const cells = await row.locator("td").allInnerTexts();
      rows.push({
        rank: Number(cells[0]),
        name: cells[1],
        played: Number(cells[2]),
        wins: Number(cells[3]),
        draws: Number(cells[4]),
        losses: Number(cells[5]),
        matchPoints: Number(cells[6]),
        gamesWon: Number(cells[7]),
        gamesLost: Number(cells[8]),
        gameDifference: Number(cells[9]),
        pointsFor: Number(cells[10]),
        pointsAgainst: Number(cells[11]),
        pointDifference: Number(cells[12])
      });
    }
    return rows;
  };

  const verifyPersistedData = async () => {
    await page.click('nav button[data-tab="tournaments"]');
    const tournament = page.locator("#tournament-list .list-item").filter({ hasText: tournamentName });
    await expect(tournament).toHaveCount(1);
    await tournament.locator('button[data-action="select"]').click();
    await page.click('nav button[data-tab="categories"]');
    const category = page.locator("#category-list .list-item").filter({ hasText: categoryName });
    await expect(category).toHaveCount(1);
    await category.locator('button[data-category-action="select"]').click();

    await page.click('nav button[data-tab="participants"]');
    await expect(page.locator("#player-list .list-item")).toHaveCount(28);
    await expect(page.locator("#team-list .list-item")).toHaveCount(14);
    for (let index = 0; index < teamNames.length; index += 1) {
      const team = page.locator("#team-list .list-item").filter({ hasText: teamNames[index] });
      await expect(team).toHaveCount(1);
      await expect(team.locator("p")).toHaveText(`${playerNames[index * 2]} & ${playerNames[index * 2 + 1]}`);
    }

    await page.click('nav button[data-tab="groups"]');
    const groupItems = page.locator("#group-list .list-item");
    await expect(groupItems).toHaveCount(2);
    for (const [groupName, expectedTeams, otherTeams] of [
      ["Group A", groupATeams, groupBTeams],
      ["Group B", groupBTeams, groupATeams]
    ]) {
      const group = groupItems.filter({ hasText: groupName });
      await expect(group).toHaveCount(1);
      await expect(group).toContainText("7 / 7 entrants");
      for (const teamName of expectedTeams) await expect(group).toContainText(teamName);
      for (const teamName of otherTeams) await expect(group).not.toContainText(teamName);
    }

    await page.click('nav button[data-tab="fixtures"]');
    const fixtureSections = page.locator("#fixture-list > .list-item");
    await expect(fixtureSections).toHaveCount(2);
    await expect(page.locator("#fixture-list .match-editor")).toHaveCount(42);
    const allMatchIds = [];
    for (const [groupName, expectedTeams] of [
      ["Group A", groupATeams],
      ["Group B", groupBTeams]
    ]) {
      const section = fixtureSections.filter({ hasText: groupName });
      const rows = section.locator(".match-editor");
      await expect(rows).toHaveCount(21);
      const pairings = [];
      const teamAppearances = Object.fromEntries(expectedTeams.map((name) => [name, 0]));
      for (const row of await rows.all()) {
        allMatchIds.push(await row.getAttribute("data-match-id"));
        const pairing = (await row.locator("h4").innerText()).replace(/^Match \d+: /, "");
        pairings.push(pairing);
        const [first, second] = pairing.split(" vs ");
        expect(expectedTeams).toContain(first);
        expect(expectedTeams).toContain(second);
        teamAppearances[first] += 1;
        teamAppearances[second] += 1;
      }
      expect(new Set(pairings).size).toBe(21);
      expect(Object.values(teamAppearances).every((count) => count === 6)).toBe(true);
    }
    expect(allMatchIds).toHaveLength(42);
    expect(allMatchIds.every(Boolean)).toBe(true);
    expect(new Set(allMatchIds).size).toBe(42);

    for (const result of results) {
      const match = await findScoringMatch(page, result.teamA, result.teamB);
      const teamAIsFirst = match.first === result.teamA;
      await expect(match.row.locator(".match-summary")).toHaveText(
        `Match winner: ${result.teamA} · Games ${teamAIsFirst ? "2-0" : "0-2"} · Points ${teamAIsFirst ? "30-25" : "25-30"}`
      );
    }

    await page.click('nav button[data-tab="standings"]');
    await expect(page.locator("#game-points-to-win")).toHaveValue("15");
    await expect(page.locator("#games-per-match")).toHaveValue("3");
    await expect(page.locator("#winning-margin")).toHaveValue("2");
    await expect(page.locator("#maximum-points")).toHaveValue("30");
    expect(await readGroupStandings("Group A")).toEqual(
      calculateExpectedScoringStandings(groupATeams, recordsFor("Group A"), scoringCase)
    );
    expect(await readGroupStandings("Group B")).toEqual(
      calculateExpectedScoringStandings(groupBTeams, recordsFor("Group B"), scoringCase)
    );
  };

  await verifyPersistedData();
  await page.reload();
  await expect(page.locator("h1")).toHaveText("Badminton Tournament Manager");
  await expect(page.locator("#sync-status")).toContainText("Local tournament data loaded");
  await verifyPersistedData();
  await page.reload();
  await expect(page.locator("h1")).toHaveText("Badminton Tournament Manager");
  await expect(page.locator("#sync-status")).toContainText("Local tournament data loaded");
  await verifyPersistedData();
});