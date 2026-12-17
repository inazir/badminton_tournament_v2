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

## 9. Staging status update (2026-12-17)

This section supersedes earlier statements that staging/CI had not run.

- **Staging app:** https://inazir.github.io/badminton_tournament_v2/
  (GitHub Pages, `staging-site` branch; static bundle from the verified
  Phase 2 tree with staging Supabase config).
- **Staging Supabase project:** `badminton-tournament-staging`,
  ref `wwgdcyobmahzbappnfem`, Central EU (Frankfurt), Free plan.
  All five migrations applied to staging only; RLS enabled on 13/13 public
  tables. Google OAuth enabled for staging; owner bootstrap completed for the
  primary owner.
- **Production and `main` remain untouched. No production deployment,
  production migration or merge has occurred.** Remote `main` remains at
  `12a7b9389eb981ac56d9ddd7647dfd3831849724`. Firebase retained.
- CI snapshot branches verified green earlier on 2026-12-17
  (Phase 1 pgTAP 64/64, Phase 2 pgTAP 82/82); corrections synchronised back
  into the original local branches (`0598cc3`, `ef962d2`). Exact original
  branches could not be pushed via the connector (no Git credentials);
  snapshot branches carry equivalent trees.

### Automated tests (latest recorded baseline)

- Node: **119/119 passed** (120/120 after the quoted-CSV parser fix).
- Playwright desktop/mobile: **42/42 passed**.
- Staging pgTAP: **82/82 passed** (previous staging verification).

### Browser acceptance tests completed on staging

Tournament `ACCEPTANCE TEST - Full Badminton Event 2027` (fictional data):

- **Men's Doubles:** 28 players, 14 teams, 2 groups of 7, 42 round-robin
  matches, standings verified, Top-four Eliminator/Qualifier playoffs,
  champion Adam Test01 + Ben Test02.
- **Kids Doubles:** 10 players, 5 teams, 1 group, 10 round-robin matches,
  final, champion Kid Alpha01 + Kid Bravo02. Kids Doubles entrant bug not
  reproduced.
- **Men's Singles:** 12 players, 2 groups of 6, 30 round-robin matches,
  cross-seeded semifinals, champion Single Alpha01.
- **Fixed League Singles 8×3:** 12 fixtures/3 rounds, standings, champion
  Fixed Alpha01. **6×3:** 9 fixtures. **7×4:** 14 fixtures/5 rounds.
- **Fixed League Doubles 5 teams×3:** adjustment preview and explicit
  organizer confirmation, 7 fixtures/4 rounds, degrees 3,3,3,3,2,
  champion Alpha+Bravo.
- **Statuses:** normal win, scored draw, administrative draw,
  suspend/resume, cancelled, invalid score rejection verified.
- **Playoffs:** Semifinals + final + third-place verified with cross-group
  seeding; champion Tie Alpha01, third place Bravo02.
- **CSV import:** preview, duplicate/missing-field errors, quoted commas,
  cancel verified. **CSV export** downloaded and headings verified.
  Printable fixture PDF opens (game-score cells blank — known defect).

### Recent defect fixes (branch `phase-2/fixed-match-league`)

- `a98cf1e` result entry one-save, draft retention, official-score stability,
  auto-completion, 1-game config, playoff warnings/champion logic,
  semifinal+third-place format, selection persistence, stable ordering,
  CSV bulk import.
- `895b953` tournament selection persistence, cache-busting.
- `243f669` surface match-save errors; one-game e2e regression.
- `f87d333` do not block edits while cloud save in progress.
- `4cc4452`/`c99d44b` playoff-bracket clearing confirmation only when
  playoff matches/scores exist.
- `f6e2dcd` proper quoted CSV parsing.
- `768ab90` queue cloud saves instead of dropping last edit.
- `8f1aa42` fix `multiGroup` TDZ breaking standings and match save.
- `959257e` allow semifinal-third-place in storage validation.

### Remaining acceptance tests / known defects

- Scorer permissions/security with a second Google account (blocked on
  account availability): invite/approve, authorized access, permitted
  result entry, owner-only restrictions, self-approval prevention,
  revocation, anonymous access.
- Mobile live verification on a physical device (Playwright mobile is
  emulation only).
- Full tie-breaker matrix live (3-way tie, manual resolution revision,
  cutoff tie) beyond current partial coverage.
- Exports: printable standings/bracket/final, A4 layout, long names;
  fix blank game-score cells in printable fixture PDF.
- Reschedule button no-op; playoff regeneration silent no-op instead of
  confirmation; draft/selection retention inconsistencies; scoring-config
  change after fixtures not updating fixture forms.
- Rotate the Supabase personal access token that was mistakenly pasted
  during OAuth setup (not saved; rotation unconfirmed).
- Decide resume/keep-paused for `badminton-singles-live` Free project.

## 10. Future features / roadmap (planned, not implemented)

Implement after the remaining Phase 2 staging acceptance tests and before
production deployment. Keep separate from current defect fixes. Neither
feature is implemented now; no schema, production, `main` or staging-data
changes are authorised by this plan.

### Feature A — Referee Management (planned)

- One main referee per match; up to two optional assistant referees.
- Registered tournament players can also serve as referees.
- Organizers can add external/guest referees.
- Global tournament configuration for referee management.
- Automatic/dynamic referee assignment.
- Manual referee selection for individual matches; assignments changeable later.
- Referee assignments in fixture views and printable exports.
- Prevent invalid or conflicting assignments where appropriate
  (e.g. refereeing own match, double-booked at same time/court).

### Feature B — Lottery and Randomisation (planned)

1. **Random Doubles Team Generation**
   - Select registered players; generate random doubles pairs with one click.
   - Never pair a player with themselves.
   - Odd player counts: clearly identify unpaired players.
   - Preview and regeneration before confirmation.
   - Save teams only after organizer confirmation.
2. **Random Group Allocation**
   - Select existing teams/entrants; randomly distribute into configured groups.
   - Balance group sizes as evenly as possible.
   - Preview and reroll before confirmation; save confirmed allocation.
   - Preserve all existing manual team and group assignment workflows.

## 11. Final defect fixes (2026-12-17)

Branch `phase-2/fixed-match-league`, HEAD `08d7dbc`.

- `41b1ea5`: Reschedule confirmation removed; printable fixture PDF now
  shows completed game scores and point difference; printable group/league
  standings tables added (rank, entrant, P/W/D/L, match points, rally
  for/against/difference, qualified); playoff regeneration confirmation
  before replacing a scored bracket; draft capture on change events.
- `08d7dbc`: Reschedule button was rendered outside `#fixture-list`, so its
  click handler never fired; handler moved to document level. Verified on
  staging: cancelled match returns to Scheduled, persists after reload.
- Browser verification (`ACCEPTANCE TEST - Final Defect Verification`):
  one-game 21-10 save/reload PASS, draft retention PASS, printable PDF
  scores + standings PASS, reschedule PASS. Playoff regeneration: bracket
  and champion preserved on cancel (browser tool auto-dismisses dialogs,
  so dialog text not directly observed).
- Automated: Node **120/120**, Playwright desktop/mobile **44/44**,
  staging pgTAP **82/82** (no DB changes in this phase).
- Scorer security test: **BLOCKED** pending second Google account sign-in.
- Production, `main`, VPS and DNS untouched; acceptance data preserved;
  no merge or production deployment. Roadmap features (referee management,
  lottery/randomisation) remain planned, not implemented.

## 12. Scorer security acceptance + pre-production review (2026-12-17)

- Owner invited `brownguygermany@gmail.com` as scorer for
  `ACCEPTANCE TEST - Final Defect Verification` only (invitation expiry
  2026-12-24). No organizer/owner privileges granted.
- Second account signed in: scorer workspace showed exactly 1 assigned
  tournament, its fixtures, and no organizer controls (no create/delete
  tournament, settings, or user management). Other tournaments not visible.
- Scorer submitted Bravo02 vs Charlie03 21-10; owner session verified
  Completed/Win official. Backend/RLS evidence: pgTAP 82/82 previously;
  scorer submission persisted through the authorized RPC only.
- Owner revoked scorer access; list became "No scorer access, invitations,
  or requests." After reload, second account showed "No organizer access.
  Request scorer access…" with no fixtures — revocation effective,
  cannot continue modifying results.
- Self-approval: scorer UI offers only request; approval is owner-side.
  Not separately attempted via API; pgTAP covers review authorization.
- Scoring configuration: changing games-per-match with saved scores
  requires confirmation that group scores + playoff bracket will be
  cleared; cancelling preserves results and config (intentionally
  restrictive, documented). No silent corruption observed.
- Playoff regeneration confirmation implemented; cancel preserves bracket
  (dialog auto-dismissed by browser tool, text not directly observed).
- Automated: Node 120/120, Playwright 44/44, staging pgTAP 82/82.
- Branch `phase-2/fixed-match-league`. Production, `main`, VPS, DNS
  untouched; acceptance data preserved. Roadmap: referee management,
  lottery/randomisation planned, not implemented.

## 13. Next Development Phase — MVP Features Before Production

Planned, not implemented. Objective: three additional feature areas in
small sequential steps, deliberately basic scope, to reach production
quickly. Branch `phase-2/fixed-match-league`, release-candidate commit
`c94f328`, staging Supabase `wwgdcyobmahzbappnfem`.

Implementation sequence:

1. Audit existing code/data model for all three areas; reuse existing
   functionality (courts, rounds, scheduling, rescheduling may partly exist).
2. Referee Management.
3. Scheduling and Match Administration.
4. Public Live Tournament View.
5. Integrated acceptance testing; final production release candidate.

Each feature gets its own checkpoint, tests and documentation update.

### Feature 1 — Referee Management (MVP)

- One main referee per match; up to two optional assistant referees.
- Registered tournament players may also act as referees (without
  duplicating player identity); external/guest referees supported.
- Basic referee registration/editing; manual assignment, reassignment,
  removal; basic automatic assignment to matches without officials.
- Prevent same person in multiple referee roles in one match; avoid
  obvious conflicts (officiating while playing simultaneously).
- Display assignments in fixtures and printable exports.
- Referee assignments must not change results or standings.
- Out of scope: qualification/certification, availability calendars,
  complex optimisation, payment/attendance.

Acceptance: assign/edit/remove main+assistants; registered player as
referee; external referee; automatic assignment; no duplicate official;
simultaneous playing/officiating conflict detection.

### Feature 2 — Scheduling and Match Administration (MVP)

Extend existing court/round/scheduling/rescheduling functionality; do not
duplicate it.

- Configure tournament courts; assign court per fixture; optional
  proposed/planned start time per fixture; organizer can edit both;
  display in fixture lists and printable exports.
- **Critical rule: proposed times are informational only.** Not a
  mandatory booking slot; must not determine whether a match may start or
  finish. Matches may be played earlier/later and in any order. Scorers
  must be able to record results for ANY eligible group match at ANY
  time, regardless of proposed time, court, round order or other
  unfinished matches. The system must never block score entry because a
  proposed time passed, a match is late, another match is unfinished, or
  a court/time conflict exists. Court/time conflicts and rest-period
  violations are advisory organizer warnings only and must never prevent
  authorized scoring. Actual status/result are independent of planned
  scheduling information.
- Conflict detection: player/team double-booking on overlapping proposed
  times; configurable minimum-rest-period violations; organizer warnings
  with acknowledge/override; never auto-move fixtures or silently change
  proposed times.
- Rescheduling by changing proposed time and/or court; preserve existing
  reschedule functionality.
- Explicit outcomes Walkover (WO), Retirement (RET), Disqualification
  (DISQ), distinct from wins/draws/suspensions/cancellations; define/test
  effects on standings, match/rally points, qualification, playoffs;
  explicit authorized organizer/scorer action per permission model;
  preserve legacy behaviour and historical results.
- Out of scope: full-day timetable optimisation, mandatory slots,
  automatic sequencing, live court occupancy, predicted durations, hard
  scheduling locks.

Acceptance: configure courts/times; edit/reschedule; overlap and
rest-period warnings; acknowledge/override; score any group match
regardless of proposed time/court, in any order; late/passed times and
warnings never block scoring; WO/RET/DISQ standings/playoff effects.

### Feature 3 — Public Live Tournament View (MVP)

- Public read-only page for explicitly published tournaments; no account
  required; no public editing/scoring/admin.
- Tournament name/basic info; published categories/participants subject
  to privacy settings; fixtures, courts, proposed times; live status and
  scores; standings and playoff brackets.
- Auto-update via existing Supabase Realtime or simple safe refresh.
- Organizer publish/unpublish; unpublishing immediately prevents public
  access.
- Security/privacy: dedicated safe public projection; RLS/backend
  enforcement, not frontend hiding; never expose emails, phone numbers,
  private user data, scorer assignments, internal permissions, private
  notes or auth details; only explicitly published tournaments accessible
  anonymously; unpublished not exposed via public APIs or predictable
  identifiers; preserve organizer/scorer permissions; database + browser
  tests for published/unpublished access.
- Out of scope: public accounts, comments/chat, push/email/SMS/WhatsApp
  notifications, public profiles/rankings, spectator analytics.

Acceptance: anonymous can view published, cannot view unpublished;
unpublish removes access; live updates visible; private data not exposed;
organizer/scorer access unchanged.

### Cross-feature architecture and compatibility

- Preserve compatibility with all existing saved tournaments; do not
  break traditional group round-robin or fixed-match leagues.
- Preserve scorer/organizer authorization.
- Proposed times never enforced slots; score entry independent of
  proposed times, court allocation, round ordering, advisory warnings.
- Public data separated from private organizer/scorer data.
- Use existing persistence/cloud-save mechanisms; avoid unnecessary
  frameworks, rewrites or new paid services; migrations only when
  genuinely necessary, tested on staging.

### Future roadmap (preserved, not in three-feature MVP)

- Random doubles team generation; random group allocation.
- Advanced seeding and draw management.
- Single elimination/consolation extensions.
- Team championships.
- Advanced BWF/international tournament functionality.

### Feature 1 completion (2026-12-17)

Referee Management MVP implemented: tournament-scoped referee roster
(registered players by reference, external referees by name), main +
up to two assistants per match with duplicate/invalid validation,
deterministic auto-assignment with preview confirmation preserving manual
assignments, fixture UI, printable Referees column. Migration
`20261217000001_referees.sql` adds `tournaments.referees` JSONB and
updates sync/build functions; applied to staging only. Node 121/121.
Staging acceptance `ACCEPTANCE TEST - Referee Management MVP` PASS:
roster + assignment persist after reload, printable fixture shows
officials. Limitations: no referee edit/remove UI yet, no CSV referee
column, auto-assignment browser flow not separately exercised.

### Feature 1.1 closure (2026-12-17)

External referee edit (stable ID, duplicate/empty validation) and remove
(inline confirm showing affected assignments, assignments cleared, player
record preserved; player-referee removal only removes eligibility) added.
Native dialogs replaced with inline confirm UI. CSV export gained
appended `main_referee`, `assistant_referee_1`, `assistant_referee_2`
columns (names, escaped, backward compatible). Node 121/121; Playwright
43/44 in one run with the timed-out persistence test passing on isolated
re-run (all 44 verified, not a single clean run). Staging pgTAP re-run
attempted but the suite assumes empty state and fails on existing
staging data (`tournament_state_pkey` duplicate) — run in CI/fresh DB.
Staging acceptance `ACCEPTANCE TEST - Referee Management Closure` PASS:
edit, auto-assign cancel/confirm (5 matches, manual preserved, no
own-match officiating), reload persistence, removal cleanup.

### Feature 2 scheduling/match administration (2026-12-17)

Proposed court/time are informational only; advisory court/player/rest
warnings (`schedulingWarnings`) never block scoring (regression test).
WO/RET/DISQ result types with explicit winner validation, winner 2 MP,
no synthetic rally points (RET official partial only). Staging: court
conflict warning + scoring despite warning PASS and persisted; WO/RET/
DISQ browser save pending GitHub Pages cache propagation of the winner
selector/storage validator (verified in code + Node tests). Node 122/122.
Feature 3 not started.

Feature 3: public.html?t=<tournament_id> read-only page, 15s refresh, allowlisted published_tournaments projection, referee names excluded, unpublish via status change removes projection. Future VPS: serve static files at badminton.germanysupport.de, same relative paths.

Feature 3 closure 2026-12-17: dedicated Closure tournament published/unpublished verified, live 15s update PASS, WO/RET/DISQ public PASS, projection keys id/name/status/dates/categories no private fields. Playwright 43/44, persistence desktop timeout intermittent (passes isolated). pgTAP fresh DB unverified. Copy/preview organizer link not implemented.

## Production-readiness audit 2026-12-17: NO-GO
PASS: Feature1/2/3 staging, Node 122/122, privacy projection, anon read-only.
PASS WITH LIMITATIONS: Playwright 43/44 intermittent persistence timeout.
NOT VERIFIED: pgTAP fresh DB, production schema/migration state (no read-only access used), physical mobile.
Migrations for production in order: 20261203000000, 20261216000000, 20261217000000, 20261217000001, 20261217000002 (verify which already applied).
Backup: Supabase backup/export + verify restore before migrations; rollback app static files, DB forward-fix preferred.
Deploy future: static files to badminton.germanysupport.de, production supabase-config, Auth redirect + Google OAuth origin/callback.

Blocker closure 2026-12-17: fresh DB NOT VERIFIED (no docker/supabase/psql locally; CI would require push, prohibited). Production comparison NOT VERIFIED (connector staging-only, no prod read access). Playwright persistence test is longest UI test (28 players/14 teams) timing out 180s under parallel load on limited CPU; passes isolated/mobile - resource contention, not proven app defect.

Release verification 2026-12-17: CI #18 all green (unit, Playwright 44/44, fresh Supabase migrations+pgTAP) https://github.com/inazir/badminton_tournament_v2/actions/runs/50133385457 snapshot release-verification/ci-snapshot. Production read-only: 13 tables, published_tournaments exists, tournaments.referees missing, no migration history recorded. Production needs 20261217000000/01/02 at deployment (verify earlier manually applied). GO for separately authorized deployment with backup+migrations.

Merged PR #1 to main merge commit cacc0b7 2026-12-17, main CI #25 success. Production not deployed.
