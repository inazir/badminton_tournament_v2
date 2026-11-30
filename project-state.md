# Project State

## Current Step

V2 local workflows and an opt-in emulator cloud workflow are implemented. Production activation and two-device validation remain pending.

Cloud saves use a trusted callable that validates tournament data and atomically regenerates allowlisted public projections. Client writes to private and public snapshots are denied in both V2 rules files. The Functions source directory includes `v2-model.js` and `v2-storage.js`; their contents match the browser copies at this review. Keep both copies synchronized after future changes.

## Repository

- Extract the archive and open its `badminton_tournament_v2` folder.
- The legacy `app.js` is excluded because it contains production configuration and is not loaded by V2.

## Current Architecture

- `index.html`, `styles.css`, and `v2-app.js` provide the browser UI; `v2-model.js` contains tournament logic, `v2-storage.js` handles validation and versioned backups, and `v2-export.js` handles CSV export.
- `v2-repository.js` provides LocalStorage and cloud adapters. LocalStorage is selected on every V2 startup; cloud storage requires an authorized sign-in and explicit selection.
- `v2-firebase.js` loads the Firebase SDK on demand. Emulator mode replaces the client configuration with the isolated demo project and connects Auth, Database, and Functions to loopback ports.
- The `functions` source contains organizer and tournament services, the shared model and validator, and callable entry points in `europe-west1`. Organizer management and validated snapshot writes use the Admin SDK.
- Cloud data uses a revisioned private snapshot and an allowlisted public projection under `/badminton_app_v2/snapshot`. Remote revision changes pause editing and require an explicit reload; they do not automatically replace the current view.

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
- The dashboard renders the selected tournament from the currently loaded repository. A separately hosted public viewer has not been verified.
- Added one selected-tournament CSV download containing category, entrant, standings, group-match, and playoff-match rows.
- CSV cells are quoted and spreadsheet formula-leading text is neutralized; filenames are sanitized for downloads.
- Added full-application JSON backup export with format, application/schema versions, and a creation timestamp.
- Added schema-validated JSON restore with legacy v1 migration, explicit replacement confirmation, and no writes until validation succeeds.
- Added `v2-repository.js` as the asynchronous persistence boundary, with LocalStorage and opt-in cloud adapters.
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
- Authentication-only bootstrap imports Firebase App/Auth; the separate organizer mode also loads Database and Functions. Both modes are disabled by default.
- Added a Primary Owner-only Organizer Management UI that gets role state from callable server responses, supports organizer add/remove and pending invitations, and never treats client email checks as authorization.
- Added injectable Cloud Functions organizer service logic for verified Google identities, owner-only add/remove/list, one-time email invitations, invitation claims, and immutable Primary Owner protection.
- Added a clearly marked non-deployable V2 RTDB rules draft. It isolates `/badminton_app_v2`, restricts organizer-management writes to Admin SDK, and exposes only the public tournament projection to unauthenticated readers.
- Added unit tests for owner/organizer/visitor roles, owner-only management, verified Google accounts, invitations, immutable owner, fail-closed configuration, legacy-path isolation, and draft-rule intent.
- Pinned the supplied Primary Owner UID in trusted Functions and the V2 rules draft. Added an optional callable-backed Organizer Management UI; its separate feature flag defaults to disabled.
- Configured Auth, Realtime Database, and Functions emulators for the isolated `demo-badminton-v2` project, with loopback-only ports and a fail-closed Functions guard. Emulator tests use synthetic data only.
- Added opt-in cloud storage for authorized organizers, revision-checked transactions, conflict pausing and explicit reload, and merge-only import from local data. LocalStorage remains unchanged and is the default.

## Local-Only Constraints

- V2 defaults to browser local storage. Cloud mode is available in the isolated emulator; production organizer authorization remains disabled.
- Firebase Authentication bootstrap and organizer authorization are disabled by default. Emulator mode explicitly enables them for the separate demo project.
- Cloud data uses a revisioned private JSON payload under `/badminton_app_v2/snapshot/private`. Local import rejects duplicate tournament IDs and leaves local data intact. Remote changes pause cloud editing until explicit reload.
- `database.rules.v2.draft.do-not-deploy.json` is not deployable and must not replace the complete ruleset because it does not preserve `/tournament_data` policy.
- The legacy application and its data remain untouched.
- Unsupported or malformed saved data is not overwritten.
- Proceed one implementation step at a time.

## Validation

- Previously reported results: 58 unit tests passed, 13 emulator tests passed, and 4 focused security checks passed. These results were supplied for handover and were not rerun or independently verified during this documentation review.
- Emulator tests use synthetic identities and tokens. They do not prove interactive Google sign-in, actual production rules, or two-device behavior.
- The Functions package contains both shared files, and their hashes matched the corresponding root files during this review. This is a source-tree check, not a deployment package build.
- The default V2 startup selects LocalStorage and disables both Firebase authentication flags by configuration. This was checked in source, not retested in a browser during handover.

## Firebase Emulator Configuration

`firebase.emulator.json` selects the `functions` source and `database.rules.v2.draft.do-not-deploy.json`. It binds Auth to `127.0.0.1:19099`, Realtime Database to `127.0.0.1:19000`, and Functions to `127.0.0.1:15001`; the emulator UI is disabled and single-project mode is enabled. Use only project `demo-badminton-v2` for local work. The Functions environment guard requires that project and both emulator host variables when running in emulator mode.

Use Node 20, Java 21, Python 3, and PowerShell from the project directory. Install dependencies, then select the locally installed Node runtime:

```powershell
npm install
npm install --prefix functions
$env:PATH = "$PWD\node_modules\node\bin;$env:PATH"
```

For default LocalStorage development, serve the V2 application and open `http://127.0.0.1:8080/index.html`:

```powershell
python -m http.server 8080 --bind 127.0.0.1
```

For emulator-backed development, start the emulators in a separate terminal, serve the app as above, and open `http://127.0.0.1:8080/index.html?firebase-emulator=1`. LocalStorage remains selected until an authorized user explicitly chooses cloud storage:

```powershell
$env:PATH = "$PWD\node_modules\node\bin;$env:PATH"
npx --no-install firebase emulators:start --config firebase.emulator.json --project demo-badminton-v2 --only auth,database,functions
```

Run the local unit suite and the isolated emulator suites with:

```powershell
$env:PATH = "$PWD\node_modules\node\bin;$env:PATH"
npm test
npx --no-install firebase emulators:exec --config firebase.emulator.json --project demo-badminton-v2 --only auth,database,functions "node --test emulator-tests/authorization.test.js"
npx --no-install firebase emulators:exec --config firebase.emulator.json --project demo-badminton-v2 --only database "node --test emulator-tests/proposed-rules.test.js"
```

Use a terminal without conflicting emulator instances. If proxy variables prevent loopback connections, clear `HTTP_PROXY`, `HTTPS_PROXY`, and `ALL_PROXY` in that terminal before starting the emulators. The emulator endpoints are bound to loopback and cannot be reached from another laptop as configured.

## Current Security Limitations

- Default V2 flags prevent Firebase initialization. This archive uses demo-only client configuration; do not enable production configuration for local testing.
- Legacy `app.js`, which initializes production Firebase, is excluded from this V2 handover.
- The emulator client uses a demo project and a local-origin check. Functions initialization is restricted to the demo project with Auth and Database emulator hosts on loopback; it fails closed otherwise and uses only the loopback Database URL. Production Functions configuration is not included.
- Neither rules file is a verified production-wide policy. The draft omits the legacy policy; the proposed file explicitly denies `/tournament_data`, which may break legacy clients. Its legacy policy has not been confirmed. Never deploy either as-is.
- Public projections intentionally expose published tournament names, participant names, standings, and match details. Review the allowlist and privacy expectations before publication. Direct client writes are denied, but production authorization has not been verified.
- Real Google sign-in, permission revocation in real sessions, cross-device synchronization, and offline/reconnection behavior remain unverified. Emulator tests alone do not establish production security.

## Production Deployment Prerequisites

1. Complete the pending two-device test and resolve any failures, including offline behavior and conflict recovery.
2. Obtain the current complete production database rules and confirm the intended legacy `/tournament_data` policy through an explicitly approved review. Back up the current rules and prepare a complete replacement; do not assume either draft preserves legacy behavior.
3. Review and test the complete rules and callable authorization for all roles, public projection privacy, direct-write denial, revocation, and legacy regressions in isolated emulators.
4. Confirm the Functions project, `europe-west1` region, Node 20 runtime, billing and APIs, dependencies, owner identity, and Auth authorized domains. Review Firebase's supported runtime requirements again at deployment time.
5. Verify the Functions deployment artifact contains `v2-model.js` and `v2-storage.js` and that they match the browser copies. There is no root `firebase.json` or `.firebaserc` in this workspace; prepare and review an explicit production deployment configuration separately.
6. Obtain separate owner approval before accessing production, enabling production flags, changing rules, or deploying. No production access or deployment was performed during this handover review.

## PENDING: TWO-DEVICE TEST ON ANOTHER LAPTOP

The previous attempt was blocked because local emulator ports were unreachable and browser automation failed. The following remain unverified:

- Owner Google sign-in.
- Organizer sign-in and permissions.
- Owner creating organizers.
- Cloud save and reload.
- Synchronization between two independent browsers or devices, including the explicit reload/conflict flow.
- Public projection access without authentication.
- Private data protection without authentication and for unauthorized users.
- Offline and reconnection behavior.

The current emulator binds only to loopback and the browser emulator mode requires a local origin. Run the isolated stack on the other laptop or separately review a secure network-accessible test setup; do not point this test at production. The Auth emulator uses synthetic identities and cannot by itself prove a real production Google sign-in. Real-provider verification needs a separately approved isolated Firebase project and setup.

## Archive-Specific Notes

Production Firebase web configuration is replaced with demo-only placeholders, and matching static test expectations are updated. The unused legacy client, local backup, demo CSV, logs, installed dependencies, and emulator artifacts are excluded. Functions source retains a production configuration branch and owner identity: do not use production without separate approval. The source workspace has no root lockfile; npm install creates one. The Functions lockfile is included.
