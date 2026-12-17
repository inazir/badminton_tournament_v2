# Project State

Review date: 2026-12-17. Statuses distinguish source implementation from
runtime or deployment verification.

## 1. Current status

- **Implemented:** Badminton Tournament Manager V2 is a static browser
  application with tournament, category, entrant, group, fixture, scoring,
  standings, playoff, dashboard, CSV, printable fixture-sheet and JSON backup
  workflows.
- **Implemented in source:** Supabase Google OAuth, owner/organizer/scorer
  roles, invitations and requests, assigned-scorer submissions, revisioned
  cloud load/save, Realtime invalidation and allowlisted published-tournament
  projections. LocalStorage remains available.
- **Owner-reported, not independently verified:** Supabase Free is used and
  production hosting exists.
- **Not verified:** Production URL, hosting provider, deployed commit,
  remotely applied migrations, live Auth/RLS/Realtime configuration, backup
  state, two-device synchronisation, offline recovery and production
  readiness.
- **Implemented on development branch:** Single League – Fixed Matches,
  including organizer UI, scheduling, status/result workflows, policy-v2
  scoring/tie-breakers, playoffs, exports, storage validation, Firebase
  Functions compatibility and a prepared Supabase function migration. It is
  not merged or deployed.
- **Retained:** Firebase code, rules, Functions and tests remain in the
  repository. Firebase is not loaded by the current `index.html`. No decision
  has been made to delete it or treat it as a supported rollback path.

## 2. Phase 1 branch

Phase 1, **Stabilisation and Reproducible Baseline**, was approved on
2026-12-16, independently reverified under the overnight mission, and committed
on branch `phase-1/stabilisation-baseline`, starting from checkpoint
`12a7b9389eb981ac56d9ddd7647dfd3831849724`. Phase 2 was then implemented on
`phase-2/fixed-match-league`.

Neither branch has been pushed because GitHub authentication is unavailable in
this environment. They must not be merged into `main`, deployed, or applied to
production Supabase without separate approval.

### Completed in Phase 1 source changes

- **A. Security:** `escapeHtml` now escapes ampersands, angle brackets and both
  quote characters, making it safe for text and quoted attributes. Regression
  tests cover malicious tournament, group, player and team names and check
  quoted attribute interpolations in `v2-app.js`.
- **B. Supabase SQL:** A new migration,
  `20261216000000_fix_scorer_request_review.sql`, maps client actions
  `approve`/`reject` to stored statuses `approved`/`rejected`, deduplicates
  tournament IDs and limits approval to 100 tournaments. It is prepared for
  staging only and has **not** been applied to production. The pgTAP plan was
  increased from 54 to 64 assertions in Phase 1 (82 after Phase 2 corrections) to cover invalid actions, approval,
  duplicate tournament IDs, assignment/role creation and rejection.
- **C. Data integrity:**
  - Corrupt or unsupported LocalStorage data is preserved under
    `badmintonTournamentManagerV2:recovery`; the original value is left
    untouched, the recovery copy can be exported, and a validated JSON backup
    can be imported to recover.
  - Schema-v1 migration preserves the original raw value under
    `badmintonTournamentManagerV2:pre-migration-backup` before overwriting it.
  - Legacy `s1`/`s2` scores are migrated even when `games` is an empty array.
  - Legacy match time ranges such as `10:00-10:20` render as editable text,
    are validated, and are preserved when saving scores. Single times retain
    the browser time picker.
  - The same storage changes were applied to `functions/v2-storage.js`.
    Its pre-existing empty-playoff validation difference from the browser copy
    was intentionally left unchanged in Phase 1.
- **D. Testing:** The standard test command includes fixture-PDF and security
  tests. Playwright has one configuration, starts the local static server
  automatically, and defines desktop and mobile Chromium projects. Browser
  regression tests cover the actual Kids Doubles player form, malicious names,
  corrupt-data recovery and legacy time-range preservation. GitHub Actions CI
  is prepared for Node 20 unit tests, desktop/mobile Playwright tests and
  local Supabase migration/pgTAP tests.
- **E. Documentation:** This file and `supabase/SETUP.md` distinguish verified
  source state from unverified production state.

## 3. Architecture

- `index.html`, `styles.css`, `v2-app.js`: static UI and orchestration.
- `v2-model.js`: entities, round-robin generation, scoring, standings, ties,
  qualification, league champion, playoffs and court conflicts.
- `v2-storage.js`: LocalStorage schema v2, validation, legacy migration,
  recovery preservation and JSON backups.
- `v2-repository.js`: local repository and revisioned cloud repository.
- `v2-export.js`: CSV and printable fixture sheets.
- `supabase-config.js`, `v2-supabase.js`: public client configuration, Google
  OAuth, RPC transport, roles/scorers and Realtime.
- `supabase/migrations/`:
  1. `20260120000000_initial.sql`
  2. `20260120000001_backend.sql`
  3. `20261203000000_harden_app_private_exec.sql`
  4. `20261216000000_fix_scorer_request_review.sql` (Phase 1; staging first)
  5. `20261217000000_fixed_match_league.sql` (Phase 2; staging first)
- `supabase/tests/rls.test.sql`: 82-assertion pgTAP suite. Diagnostic SQL files live under
  `supabase/diagnostics/` so `supabase test db` does not execute them.
- Firebase remains a parallel historical implementation under `app.js`,
  `v2-firebase.js`, `firebase-config.js`, rules files and `functions/`.
  Draft/proposed Firebase rules are review artifacts and must not be deployed
  without separate review.

Persistence remains whole-store based. Local mode stores one JSON envelope in
LocalStorage. Cloud mode loads/saves the complete store through revisioned
Supabase RPCs; SQL normalises entities and reconstructs the V2 shape. There is
no offline operation queue or field-level merge. A remote change or revision
conflict pauses cloud editing until reload or switching storage.

## 4. Test status

Verified during Phase 1 preparation on 2026-12-16:

- Baseline before changes: **97/97** root Node tests passed.
- After sub-phases A-C: **103/103** tests passed with `npm test`, including the
  previously separate 3 fixture-PDF tests, 3 security tests and 3 new
  storage/recovery/time tests.
- The same 103 tests passed using the project Node **20.19.5** binary from
  installed dependencies.
- Phase 1 Playwright: **40/40 passed** (20 desktop Chromium and 20 mobile
  Chromium), including Kids Doubles player-form, malicious-name, corrupt-data
  recovery and legacy time-range regression tests.
- Phase 2 unit suite after scheduler/validation corrections:
  **118/118 passed** under Node 20.19.5, including Fixed-Match
  scheduling/status/scoring/tie-breaker/storage/export tests and a
  deterministic scheduler parameter sweep.
- Phase 2 Playwright: **42/42 passed** (21 desktop Chromium and 21 mobile
  Chromium), including the Fixed-Match adjustment/status/standings/playoff
  workflow.
- All five Supabase migrations applied in order to a disposable PGlite
  Postgres database; fixed validator, standings, public projection and
  suspended-champion checks passed. This is not Supabase CLI or pgTAP.
- Local Supabase pgTAP execution has not run because Docker/Supabase CLI are
  unavailable. CI is prepared to run it, but GitHub authentication prevented
  pushing either development branch, so GitHub Actions has not run.
- Firebase emulator tests were not run; Firebase was retained and its model,
  storage, public projection and scorer service were synchronised in source.
- Real Google OAuth, live RLS, Realtime, revocation while connected,
  two-device synchronisation and production behaviour remain unverified.

## 5. Known limitations and outstanding issues

Phase 1 does not resolve every audit finding. Remaining work includes:

- Verify Supabase in an isolated staging project before applying the new
  migration anywhere else.
- Strengthen server-side validation/audit/versioning for the whole-store save
  RPC; it currently checks manager authorization, revision and top-level
  shape, but does not reproduce all browser validation.
- Decide whether an anonymous shareable public-results viewer is required.
  SQL generates a published projection, but the frontend does not consume it.
- Decide completed/archived public visibility and privacy expectations for
  participant names, including children.
- Verify organiser scope, invitation claiming, revocation, concurrent edits,
  Realtime reconnect and offline behaviour with real staging accounts/devices.
- Establish production deployment, security headers/CSP, cache policy,
  monitoring, external backups, restore rehearsal and rollback procedures.
- Decide Firebase disposition: supported rollback, archive or removal.
- Address scheduling, walkover/retirement/draw, bulk import, delete/duplicate,
  audit/undo, accessibility and other product gaps only if approved.
- Supabase Free limits and pausing/backup behaviour must be rechecked before
  relying on them.

## 6. Single League – Fixed Matches

Implemented on `phase-2/fixed-match-league`; see
`docs/fixed-match-league.md` for the full specification.

- Category format selection, matches-per-entrant configuration, Singles and
  Doubles, odd/even entrant counts, one overall standings table and playoffs
  from overall rankings.
- Deterministic bounded scheduler with exact target degrees and confirmed
  fair adjustment when entrants × matches is odd. Even entrant counts use
  repeated circle-method cycles; odd counts use complete-graph cycles plus a
  bye-quota remainder matched with Edmonds' blossom algorithm. This targets
  the mathematical minimum round count and repeat lower bound directly,
  permutes rounds to reduce completed-entrant byes, persists generation
  metadata, never reports search nodes above budget, and keeps honest
  optimality flags.
- Separate match status/result model, administrative/scored draws, suspended
  and cancelled handling, rescheduling and explicit no-reschedule confirmation.
- Scoring policy v2 (win 2, draw 1, loss 0) and universal tie-breakers for new
  categories; legacy categories retain saved scoring until explicit adoption.
- Manual tie resolution with deterministic fingerprint and qualification-cutoff
  blocking.
- CSV and printable A4 exports with format, standings, status/result and
  qualification; non-official partial scores are suppressed.
- LocalStorage, Firebase Functions and Supabase JSONB compatibility. Supabase
  migration `20261217000000_fixed_match_league.sql` is function-only and
  prepared for local/staging verification, not production.

Remaining decisions: whether scorers may record draws/suspend/cancel, public
viewer/privacy policy, Firebase disposition, staging/production deployment,
and whether/when to merge the development branches.

## 7. Development rules

- Work on a dedicated branch, never directly on `main`.
- Preserve existing functionality, saved tournaments, backups and backward
  compatibility.
- Do not rewrite the application or introduce a new framework without approval.
- Do not modify production Supabase, hosting or configuration without separate
  approval.
- Do not delete Firebase until its future is explicitly decided.
- Do not weaken RLS, authorization, validation or security.
- Do not silently change tournament scoring or standings.
- Keep changes small, logically separated and reviewable.
- Run relevant tests after every change.
- Maintain this file with completed work, test results, outstanding issues and
  next steps.
- Merge, deployment and production migration each require separate approval.

## 8. Next step

Connect GitHub, push `phase-1/stabilisation-baseline` and
`phase-2/fixed-match-league`, and let CI run unit, Playwright and Supabase
pgTAP jobs. Fix any CI failures on the development branch. Then verify in
Supabase staging with real owner/organizer/scorer/visitor accounts before any
merge, deployment or production migration decision.
