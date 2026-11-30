# Court Management Audit

Audit scope: the Badminton Tournament V2 application loaded by `index.html`. The legacy `app.js` demo is not loaded by `index.html` and was not treated as the active V2 workflow.

**Test result:** `node --test tests/*.test.js` passed all 44 tests. Court-management-specific tests are absent.

## Findings

### 1. Tournament-level court count

**Result: NOT IMPLEMENTED**

- Relevant files:
  - `v2-model.js`
  - `v2-app.js`
  - `index.html`
- Relevant functions/UI:
  - `createTournament`
  - Tournament form and `save-tournament`
- Actual implementation:
  - A tournament contains only id, name, dates, description, status, and categories. It has no court count or court collection.
  - The tournament form provides no court count or court-management controls.
- Missing functionality:
  - Configure the number or set of courts for a tournament.

### 2. Custom court names

**Result: NOT IMPLEMENTED**

- Relevant files:
  - `v2-model.js`
  - `v2-app.js`
- Relevant functions/UI:
  - `generateRoundRobin`
  - `generatePartialRoundRobin`
  - `createPlayoffMatch`
  - Match `Court` text inputs
- Actual implementation:
  - Every match has a free-text `court` string, initialized to `""`.
  - An organizer can type an arbitrary name into a match, but the application has no court entity or configured court-name registry.
- Missing functionality:
  - Define courts once with custom names and use those names consistently instead of ad hoc strings.

### 3. Add, rename, and remove courts

**Result: NOT IMPLEMENTED**

- Relevant files:
  - `v2-model.js`
  - `v2-app.js`
  - `index.html`
- Relevant functions/UI:
  - Tournament/category model constructors
  - Fixture and playoff court text inputs
- Actual implementation:
  - There is no court list, court add control, rename control, remove control, or court lifecycle handling.
- Missing functionality:
  - Complete court CRUD and handling for assignments that reference a removed court.

### 4. Assign an individual fixture/match to a court

**Result: IMPLEMENTED AND VERIFIED**

- Relevant files:
  - `v2-app.js`
  - `v2-model.js`
  - `v2-storage.js`
- Relevant functions/UI:
  - `renderFixtures`
  - `fixture-list` save click handler
  - `renderPlayoffs`
  - `playoff-list` save click handler
  - `generateRoundRobin`
  - `createPlayoffMatch`
- Actual implementation:
  - Individual group-stage matches display a free-text Court input.
  - Individual ready playoff matches display the same Court input.
  - The save handlers copy the entered string into `match.court`, and save the match in the category's `matches` or `playoffs.matches` object.
- Limitations:
  - This is assignment to arbitrary text, not assignment to a configured court record.

### 5. Change an existing court assignment

**Result: IMPLEMENTED AND VERIFIED**

- Relevant files:
  - `v2-app.js`
- Relevant functions:
  - `fixture-list` save click handler
  - `playoff-list` save click handler
- Actual implementation:
  - The Court input is pre-populated with `match.court`.
  - Editing the text and pressing Save match updates `match.court`, rerenders the relevant view, and persists the state.
- Limitations:
  - There is no court dropdown or validation against an existing court registry.

### 6. Court names in fixture lists and match details

**Result: IMPLEMENTED AND VERIFIED**

- Relevant files:
  - `v2-app.js`
- Relevant functions:
  - `renderFixtures`
  - `renderPlayoffs`
  - `renderDashboard`
  - `renderDashboardMatch`
- Actual implementation:
  - Group fixtures show the court value in the Court input.
  - Playoff matches show the court value in the Court input.
  - The public dashboard combines `match.time` and `match.court` and displays the court in schedule/match details.
- Limitations:
  - Names are only raw match text, with no configured court-name presentation or normalization.

### 7. Persist court configuration and assignments after reload

**Result: PARTIALLY IMPLEMENTED**

- Relevant files:
  - `v2-app.js`
  - `v2-repository.js`
  - `v2-storage.js`
- Relevant functions:
  - `loadApplicationState`
  - `saveV2State`
  - `TournamentRepository.createLocalStorageRepository`
  - `TournamentStorage.load`
  - `TournamentStorage.save`
  - `validateGroupMatches`
  - `validatePlayoffs`
- Actual implementation:
  - Match court strings are included in match records and validated as optional strings.
  - Match saves call `saveV2State`, which writes the complete V2 store to the `LocalStorage` backup envelope.
  - Reload calls `TournamentStorage.load`, validates the envelope, and restores matches.
- Missing functionality:
  - No court configuration exists to persist.
  - Assignment persistence works; configuration persistence does not.

### 8. Preserve court assignments during JSON export/import

**Result: IMPLEMENTED AND VERIFIED**

- Relevant files:
  - `v2-app.js`
  - `v2-repository.js`
  - `v2-storage.js`
- Relevant functions:
  - `exportBackup`
  - `parseBackup`
  - `TournamentRepository.importBackup`
  - `export-backup` and `import-backup` handlers
- Actual implementation:
  - JSON backup export serializes the complete store, including each match's `court` string.
  - Import validates and then replaces the store, preserving the imported match assignments.
  - Existing storage tests verify complete JSON backup round trips.
- Limitations:
  - No tournament court registry or court IDs exist to preserve.

### 9. Preserve court assignments during fixture regeneration

**Result: NOT IMPLEMENTED**

- Relevant files:
  - `v2-app.js`
  - `v2-model.js`
- Relevant functions:
  - `fixture-config-form` submit handler
  - `generateRoundRobin`
  - `generatePartialRoundRobin`
- Actual implementation:
  - Regeneration builds a fresh `matches` object from newly generated match records.
  - Generated matches initialize `court: ""`.
  - Existing fixture assignments and schedule details are intentionally replaced.
- Missing functionality:
  - Match identity/key mapping needed to retain assignments across draw regeneration, especially for unchanged pairings.

### 10. Overlapping-match court warnings or validation

**Result: NOT IMPLEMENTED**

- Relevant files:
  - `v2-app.js`
  - `v2-model.js`
  - `v2-storage.js`
- Relevant functions:
  - Match save handlers
  - `validateGroupMatches`
  - `validatePlayoffs`
- Actual implementation:
  - Match times are stored and editable as HTML `type="time"` values.
  - No overlap/conflict calculation, court/date context, or warning appears in the save handlers or validators.
  - Storage validates that `time` and `court` are strings, not scheduling conflicts.
- Missing functionality:
  - Detect overlapping time ranges on the same court, including across group-stage and playoff matches, and show a warning or block saving.

### 11. Singles and Doubles support

**Result: IMPLEMENTED AND VERIFIED**

- Relevant files:
  - `v2-app.js`
  - `v2-model.js`
  - `v2-storage.js`
- Relevant functions:
  - `getCategoryEntrants`
  - `renderFixtures`
  - `renderDashboardCategory`
  - `validateCategory`
- Actual implementation:
  - Singles use participants and Doubles use teams, but both share the same category match structure and free-text court field.
  - The same fixture/playoff UI and save handlers serve either category type.
  - The existing storage fixture includes both Singles and Doubles categories.
- Limitations:
  - Support is only at the generic match-field level; there is no court registry or configured-court workflow for either format.

## Concise Summary

### What already works?

- Individual match and playoff records can store an arbitrary court string.
- An organizer can edit a court string after fixture generation and save it.
- Court text is visible in fixture/playoff editors and in dashboard schedule details.
- Assignments persist in LocalStorage and survive JSON backup round trips.
- The same data/UI paths apply to both Singles and Doubles categories.

### What is missing?

- Tournament-level court count or court configuration.
- Court entities, custom court-name management, and add/rename/remove controls.
- Court selectors instead of arbitrary free text.
- Court assignment preservation during fixture regeneration.
- Court overlap/conflict validation for matches using the same court and time.
- Court columns or court fields in CSV export.
- Court-management-specific automated tests.

### Minimum implementation required

1. Add a tournament court collection, for example `courts: { courtId: { id, name } }`, plus tournament UI for add, rename, and remove.
2. Replace or supplement the match `court` string with a `courtId`, retaining a display name migration fallback for existing backups.
3. Render configured courts in group-stage and playoff Court selectors and update assignments on Save match.
4. Preserve existing assignments by matching unchanged fixtures on a stable fixture/pairing key before replacing generated matches; initialize new matches with no court.
5. Add overlap validation using configured court IDs and `<HH:MM>` time ranges, covering group-stage and playoff matches.
6. Include court names/IDs in CSV export and add focused tests for CRUD, persistence, import/export, regeneration, overlap detection, Singles, and Doubles.
