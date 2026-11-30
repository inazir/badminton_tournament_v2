# Project State

## Current Step

Step 21: Temporary Firebase Authentication-only bootstrap enabled; organizer authorization remains inactive

## Repository

- Project location: `C:\DEV\Repos\badminton_tournament_v2`
- Git repository: initialized locally; changes are uncommitted
- Baseline: copied from `C:\DEV\Repos\high-voltage-badminton-tournament-v2\index.html`
- Original application repository remains unchanged

## Completed Work

- Separated the original inline styles and scripts into local files.
- Built V2 tournament, category, participant/team, group, fixture, standings, and playoff workflows.
- Added versioned browser-local persistence under `badmintonTournamentManagerV2`.
- Added game-by-game scoring for best-of-1/3/5/7, configurable target, winning margin, optional cap, and match points.
- Added standings totals for match points, wins, games, and points, with configurable tie-break order.
- Migrated schema-v1 single-score matches to schema v2 while preserving their historical outcomes.
- Added focused model and migration tests in `tests\v2-model.test.js`.
- Added overall league standings across groups and a champion banner that works for singles and doubles without requiring playoffs.
- League champions are only declared after every scheduled group match is complete; tied leaders remain undecided.
- Added saved manual ordering for tied entrants in group and overall standings.
- Manual orders are applied after configured tie-break rules, unlock playoff qualification cutoffs, and persist in local storage.
- Manual decisions are invalidated automatically when relevant scores, entrants, or scoring rules change.
- Changing a group ranking clears an existing playoff bracket after confirmation.
- Added fixed-size semifinal (4 qualifiers) and quarterfinal (8 qualifiers) options alongside existing playoff formats.
- Corrected seeded bracket placement so top seeds advance on separate paths and can only meet in the final.
- Added a read-only dashboard for the selected tournament with category champions, group standings, fixtures, and results.
- Dashboard content is rendered from local data only and explicitly notes that it is not publicly hosted or shared online.
- Added one selected-tournament CSV download containing category, entrant, standings, group-match, and playoff-match rows.
- CSV cells are quoted and spreadsheet formula-leading text is neutralized; filenames are sanitized for downloads.
- Added full-application JSON backup export with format, application/schema versions, and a creation timestamp.
- Added schema-validated JSON restore with legacy v1 migration, explicit replacement confirmation, and no writes until validation succeeds.
- Added `v2-repository.js` as the asynchronous persistence boundary; the current adapter remains localStorage-only.
- Routed V2 application reads and writes through the repository, with loading/saving/error status and save-failure rollback.
- Expanded nested validation for tournament records, teams, groups, schedules, scores, scoring settings, tie resolutions, and playoff progression.
- Preserved existing scoring configuration during legacy migration and verified valid playoff bye slots.
- Added round-robin, duplicate-fixture, score/standings recalculation, playoff invalidation, backup, migration, and storage-failure tests.
- Group setup supports configurable group counts and maximum group sizes, with balanced automatic allocation and capacity checks for manual assignments.
- Qualification totals are calculated from each category's actual group sizes; qualification and playoff selections remain category-specific.
- The existing top-four IPL playoff is permitted only with exactly four qualifiers; incompatible formats display a validation message without changing saved settings.
- Fixture generation supports full round-robin and randomized partial round-robin, with a configurable matches-per-team count for each group.
- Partial schedules use randomized round-factor selections for even group sizes and a cycle-factor decomposition for odd group sizes, then schedule matches without same-round participant collisions.
- Partial draws validate mathematical feasibility, prevent repeated pairings, persist exact opponent assignments, and require confirmation before replacing an existing draw or entered results.
- Backup/storage validation checks persisted partial match counts per team; standings continue to use only scheduled matches and entered results.
- Added a temporary Google Authentication-only bootstrap using the supplied complete Firebase Web App config; it does not require the Primary Owner UID and exposes only Google sign-in, sign-out, and auth-state observation.
- Bootstrap displays the authenticated Firebase UID and reports whether the Firebase Auth email is verified; it clearly states organizer authorization is not configured.
- Bootstrap imports only Firebase App/Auth and exposes no database, Functions, organizer-management, or privileged client methods. The full Firebase feature flag remains disabled.
- Added a Primary Owner-only Organizer Management UI that gets role state from callable server responses, supports organizer add/remove and pending invitations, and never treats client email checks as authorization.
- Added injectable Cloud Functions organizer service logic for verified Google identities, owner-only add/remove/list, one-time email invitations, invitation claims, and immutable Primary Owner protection.
- Added a clearly marked non-deployable V2 RTDB rules draft. It isolates `/badminton_app_v2`, restricts organizer-management writes to Admin SDK, and exposes only the public tournament projection to unauthenticated readers.
- Added unit tests for owner/organizer/visitor roles, owner-only management, verified Google accounts, invitations, immutable owner, fail-closed configuration, legacy-path isolation, and draft-rule intent.

## Local-Only Constraints

- V2 uses browser local storage only; no cloud synchronization or database writes are enabled.
- Firebase Authentication-only bootstrap is enabled in local configuration; organizer authorization and cloud data access remain disabled. No Firebase project, emulator, or production data was accessed.
- LocalStorage remains the only active tournament repository. No cloud tournament persistence, cross-device sync, or cloud migration is implemented.
- `database.rules.v2.draft.do-not-deploy.json` is not deployable, contains a Primary Owner UID placeholder, and must not replace the complete ruleset because it does not preserve `/tournament_data` policy.
- The legacy application and its data remain untouched.
- Unsupported or malformed saved data is not overwritten.
- Proceed one implementation step at a time.

## Validation

- `node --check` passes for all 13 JavaScript files, including the legacy `app.js` and new Functions source.
- `node --test` passes all 44 tests across the model, storage, and organizer-service suites.
- Qualification coverage includes two- and three-group totals, different qualification positions, and incompatible playoff counts.
- Partial fixture coverage includes 8-team draws with five and six matches per team, odd-sized groups, full round-robin, impossible configurations, duplicate prevention, per-group settings, standings, and persistence.
- Static checks found no missing app DOM IDs or local script/style assets.
- Existing schema-v2 data loads without being rewritten; synthetic legacy v1 data migrates while retaining recorded results.
- Backup round-trip, invalid backup rejection, unsupported versions, and storage read/write failures are covered by tests.
- Organizer-service behavior is covered by local unit tests using an in-memory database/auth mock; Firebase Emulator rules/callable behavior remains unverified.
- Firebase Web config validation confirms all supplied client fields are present; a mocked SDK test verifies Auth-only initialization without a Primary Owner UID and verifies that no privileged API is exposed. Actual remote SDK initialization and interactive Google sign-in were not attempted.

## Next Step

Verify the supplied Firebase Web configuration against project settings and obtain the Primary Owner UID; then configure and test Functions and the complete ruleset in Firebase Emulators. Do not deploy until the existing whole-database rules and `/tournament_data` policy have been reviewed and explicitly approved. No cloud integration, deployment, or production/local browser data operation was performed.
