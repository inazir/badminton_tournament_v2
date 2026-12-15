# Project State

Review date: 2026-12-09. Statuses distinguish source implementation from
runtime or deployment verification.

## 1. Current Project Status

- **Implemented:** Badminton Tournament Manager V2 is a browser application
  with tournament, category, entrant, group, fixture, scoring, standings,
  playoff, dashboard and export workflows.
- **Implemented:** Supabase is the selected cloud persistence platform.
  LocalStorage remains available. Supabase Free was selected to support the
  $0-cost goal; the current project's actual plan and charges were not checked.
- **Not verified:** Cloud deployment, real Google sign-in, permissions,
  two-device synchronization, offline recovery and production readiness.
- **Pending:** The proposed Single League - Fixed Matches format has not been
  approved or implemented as a distinct format.

## 2. Current Development Environment

PC2 is Windows 11 Enterprise, 64-bit. The following were checked on
2026-12-09:

- **Verified:** Node.js 26.12.1, npm 11.20.0, Python 3.14.10, Git 2.56.0
  for Windows and Java 21.0.11 run from the terminal.
- **Missing in checked locations:** Node 20 on PATH or in the checked
  project and user installation paths. The root package specifies Node
  20.19.5; `functions\package.json` specifies Node 20.
- **Missing:** Root and Functions `node_modules`, the project Playwright
  package and the default Playwright browser cache. No custom browser cache
  was checked in this review.
- **Missing:** Supabase CLI on PATH.
- **Previously verified, not retested in this review:** Python's local HTTP
  server served the application and it opened in LocalStorage mode.
- **Not verified:** Cloud connectivity or installed Node versions outside
  the checked locations. No dependencies were installed during this review.

## 3. Repository and Git Status

- **Verified before this documentation edit:** Branch `main`, tracking
  `origin/main`, with a clean working tree. `origin` points to the intended
  GitHub repository over HTTPS; no remote network check was performed here.
- **Verified HEAD:** `f220e76b678362b369b947b6cb6b4cabdd282772`,
  `chore: checkpoint V2 cloud persistence and tournament workflows`.
- PC2 was transferred from a ZIP and subsequently connected to Git history.
  Before this documentation edit, all 57 project files matched the external
  transfer backup by SHA-256. The Git metadata is excluded from that backup
  comparison. This documentation update intentionally changes this file.
- A prior `git fetch origin` timed out; a direct fetch of the same HTTPS URL
  succeeded. `origin/main` is a local tracking reference, not proof that the
  remote has not changed since the last fetch.

## 4. Current Architecture

- `index.html`, `styles.css` and `v2-app.js`: static browser entry point,
  UI, application orchestration, scoring, dashboard and scorer controls.
  The dashboard displays the selected tournament from the loaded repository.
- `v2-model.js`: entities, group and partial round-robin schedules, score
  validation, standings, ties, qualification helpers and playoff brackets.
- `v2-storage.js`: LocalStorage schema v2, nested validation, legacy v1
  migration and validated JSON backup import/export.
- `v2-repository.js`: asynchronous local and revisioned cloud repositories;
  validates snapshots, rejects conflicting revisions and duplicate IDs on
  local-to-cloud merge.
- `v2-export.js`: tournament CSV and printable fixture PDF generation.
- `supabase-config.js` and `v2-supabase.js`: public client configuration,
  Google OAuth, role and scorer RPCs, cloud transport and Realtime events.
  `index.html` loads the Supabase JavaScript client from a CDN.
- `supabase\migrations\20260120000000_initial.sql`: tables, row-level
  security, role and access RPCs, revisioned load/save and public projection
  infrastructure. `20260120000001_backend.sql`: normalized entity
  synchronization, scoring, standings, projections and scorer RPCs.
  `20261203000000_harden_app_private_exec.sql`: private-schema execution
  privilege hardening and default privilege changes.
- `supabase\tests\rls.test.sql` contains database and authorization tests;
  the other SQL files in `supabase\tests` are diagnostics.
- There are no `v2-app\model`, `v2-app\storage` or `v2-app\repository`
  directories in this repository; those modules are root-level files.

### Historical Firebase and legacy files

- **Retained, not loaded by the current V2 entry point:** `v2-firebase.js`,
  `firebase-config.js`, Firebase database rules and `functions\` callable
  services. `app.js` is also present but is not loaded by `index.html`.
  Firebase unit and emulator test scripts remain in the repository.
- `functions\v2-model.js` and `functions\v2-storage.js` are backend copies.
  Model files matched by hash in this review; storage files did not match
  byte-for-byte. Review relevant behavior in both copies before changing it.
- `firebase.json` configures Functions and database rules, not static
  hosting; `firebase.emulator.json` configures an isolated emulator stack.
  These files do not establish an active production deployment. There is no
  `.firebaserc`, GitHub Actions workflow, Vercel or Netlify config in the
  checked root. Actual hosting and deployment status are unknown.
- The draft and proposed Firebase rules are historical review artifacts, not
  approved production rules. The draft omits the legacy data policy; the
  proposed rules deny that path. Do not deploy either without separate review.

## 5. Completed and Verified Work

- **Implemented; unit-tested in this review:** Singles and doubles entrants,
  group setup, single/double and randomized partial round-robin fixtures,
  scores, configurable tie-break order, standings and manual tie resolution.
- **Implemented; unit-tested in this review:** Semifinal, quarterfinal,
  single-elimination and top-four playoffs; seeded semifinal placement;
  league champion checks; score and playoff invalidation behavior.
- **Implemented; unit-tested in this review:** Court conflict detection,
  CSV export, validated JSON backups, legacy migration and repository
  conflict handling. Fixture PDF unit tests also passed separately.
- **Fixed:** Kids Doubles ghost-entrant bug — individual player IDs were
  added to group entrants in Doubles categories. The player submission
  handler now adds individual players to groups only for Singles
  categories; Doubles groups contain team IDs only. Regression tests
  added for Singles and Doubles automatic/manual allocation, invalid
  individual entrants in Doubles, and doubles team creation.
- **Implemented; not independently verified against a live backend:** Google
  OAuth, owner/organizer/scorer access flows, cloud saves, event subscriptions,
  assigned scoring and public tournament projections.
- Test coverage demonstrates selected scenarios, not every UI, deployment,
  authorization or multi-device workflow.

## 6. Current Persistence and Supabase Status

- LocalStorage is the initial repository. The app attempts to load cloud data
  automatically after a signed-in owner or organizer is authorized; users can
  also switch repositories. Local data is retained. Local-to-cloud import
  rejects duplicate tournament IDs rather than overwriting them.
- Cloud load/save uses `load_tournament_store` and
  `save_tournament_store` RPCs. The browser validates store data; saves use an
  expected revision. A conflict or detected remote change pauses cloud edits
  until the user reloads or switches storage.
- Supabase SQL stores entities in relational tables and JSONB settings,
  reconstructs the V2 store and creates allowlisted published projections.
  The dashboard is not proof of a separately hosted anonymous public viewer.
- Source implements Google identity checks, owner/organizer/scorer roles,
  invitations, assigned scoring, RLS and Realtime events. The save RPC checks
  authorization, revision and top-level input shape; it does not reproduce
  all browser-side nested validation.
- `supabase-config.js` has non-empty public configuration fields. Their
  validity and the active remote project were not verified. Do not place a
  service-role key, database password or other secret in frontend code.
- **Not verified:** Whether migrations were applied remotely, actual RLS and
  RPC behavior, publication privacy, authorization/revocation, concurrent
  edits or cloud recovery. Do not infer deployment status from source files.
  `supabase\SETUP.md` contains setup guidance, but its statement that client
  configuration is blank is outdated for this checkout.

## 7. Validation and Test Status

Results from this review on 2026-12-09, using Node 26.12.1:

- **Passed:** `npm.cmd test` - 94 tests (88 pre-existing + 6 regression tests
  for the Kids Doubles bug fix).
- **Passed:** `node --test tests/v2-fixture-pdf.test.js` - 3 tests. This
  suite is not included in the root `test` script.
- **Failed to start:** `npm.cmd run test:e2e` - Playwright is not installed.
  The repository contains `playwright.config.js` and `playwright.config.mjs`;
  the JS configuration targets Chromium and `http://127.0.0.1:8000`.
- **Not run:** `npm.cmd run test:emulators`, Supabase SQL/RLS tests, real
  authentication, production tests and E2E browser workflows. The emulator
  script is retained for the historical Firebase stack.
- Earlier project-state handover reported 58 unit tests, 13 emulator tests
  and 4 security checks; those historical results were not independently
  reverified here and do not establish current deployment security.

## 8. Known Limitations and Outstanding Issues

- Install or select the project-supported Node 20 and required dependencies
  before establishing a supported-runtime baseline. Playwright and its
  Chromium browser are needed for E2E; Supabase CLI and an isolated local
  stack are needed for local database tests.
- Local application startup was not retested in this review. A previous PC2
  check served it successfully; cloud connectivity was not verified.
- The project has two Playwright configuration files. Their effective
  selection and full E2E behavior remain unverified on this PC.
- Verify public projection privacy, scorer access, real Google sessions,
  revocation, conflict handling and two-device/offline behavior in an
  approved isolated environment before any production use.
- Browser and backend validation and standings logic are duplicated; changes
  must not silently diverge. Older clients and backups need compatibility
  review when data semantics change.

## 9. Planned Work - Single League Fixed-Match Format

**Pending design and approval; not implemented as a distinct format.**

- One common league table; configurable equal numbers of distinct opponents;
  no self-pairings or repeated pairings; randomized draw with no entrant
  playing twice in a round.
- Validate `N` entrants and `M` matches each: `N * M / 2` must be integral,
  `M < N`, and generation must produce a valid schedule.
- Qualify the top two directly for a final, or the top four for semifinals
  and a final. Intended ranking: match wins, point difference, points scored.
  Ties affecting qualification or seeding may need manual resolution.
- Existing `generatePartialRoundRobin` may be reusable; existing semifinal
  bracket generation seeds 1 vs 4 and 2 vs 3. Existing standings use five
  configurable criteria, not the proposed fixed three.
- UI, dashboard, scorer, public projection and export paths currently assume
  groups. Supabase SQL/RPC logic may require changes for ranking and
  public/scorer consistency. Preserve existing scoring and saved tournaments.

## 10. Decisions Awaiting Approval

The following are recommendations, not approved decisions:

1. Support singles and doubles.
2. Reject zero matches per entrant; require at least one.
3. Require manual resolution of exact ties affecting qualification or seeding.
4. Initially reuse the existing group-shaped internal storage while presenting
   one league table without traditional groups to users.

## 11. Development Rules and Constraints

- Preserve existing formats and workflows, saved tournaments and backups.
- Work incrementally; avoid unrelated refactoring. Keep duplicated browser
  and backend validation and business logic consistent.
- Present any Supabase SQL migration for manual review and approval before
  changing a database. Never perform unapproved production changes.
- Avoid unnecessary paid services; retain the free-tier cost goal.
- Validate changes with relevant automated and regression tests. Do not commit
  or push without explicit approval.

## 12. Next Recommended Step

The Kids Doubles ghost-entrant bug is fixed and verified (94 tests passing).
Review and approve the pending Single League - Fixed Matches format decisions
and implementation scope. Then establish a Node 20 test baseline and implement
incrementally. Review any required SQL separately before applying it to any
database.
