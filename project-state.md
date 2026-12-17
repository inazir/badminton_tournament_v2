# Project State

Review date: 2026-12-16. Statuses distinguish source implementation from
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
- **Pending:** Single League - Fixed Matches has not been approved or
  implemented as a distinct format.
- **Retained:** Firebase code, rules, Functions and tests remain in the
  repository. Firebase is not loaded by the current `index.html`. No decision
  has been made to delete it or treat it as a supported rollback path.

## 2. Phase 1 branch

Phase 1, **Stabilisation and Reproducible Baseline**, was approved on
2026-12-16 and is being prepared on branch
`phase-1/stabilisation-baseline`, starting from checkpoint
`12a7b9389eb981ac56d9ddd7647dfd3831849724`.

The branch must not be merged into `main`, deployed, or applied to production
Supabase without separate approval.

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
  increased from 54 to 64 assertions to cover invalid actions, approval,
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
- `supabase/tests/rls.test.sql`: 64-assertion pgTAP suite. Diagnostic SQL files live under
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
- Playwright: **40/40 passed** (20 desktop Chromium and 20 mobile Chromium),
  including Kids Doubles player-form, malicious-name, corrupt-data recovery and
  legacy time-range regression tests.
- Local Supabase pgTAP execution has not run because Docker/Supabase CLI are
  unavailable in the Phase 1 environment. CI is prepared to run it, but CI has
  not run on GitHub because the branch has not been pushed.
- Firebase emulator tests were not run in Phase 1; Firebase was retained
  unchanged except for the shared storage-copy synchronisation described
  above.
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

## 6. Single League - Fixed Matches

**Pending design and approval; not implemented.**

Open decisions:

1. Support Singles and Doubles?
2. Reject zero matches per entrant and require at least one?
3. Require manual resolution of exact qualification/seeding ties?
4. Reuse group-shaped internal storage while presenting one league table?

No Phase 1 change implements this format or changes existing scoring or
standings.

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
- After Phase 1, stop and request approval before Phase 2 or new features.

## 8. Next step

Complete Phase 1 verification, review the branch diff, and obtain approval
before merging, pushing for CI, applying the SQL migration to staging, or
starting Phase 2.
