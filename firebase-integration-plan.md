# Firebase Integration Plan — Phase 1 and Foundation Status

**Update:** Isolated Auth, Database, and Functions emulator tests now run against `demo-badminton-v2` using synthetic data. See [project-state.md](project-state.md) for setup and current limitations. The historical notes below predate that emulator run.

## Current implementation status

The initial repository review has been followed by an inactive Firebase Authentication and multi-organizer foundation. This is not a completed Firebase integration:

- The existing LocalStorage repository remains the active application repository; tournament reads, writes, imports, and exports remain local.
- Temporary Google Auth bootstrap is enabled using the supplied Web App config. It initializes only Firebase App/Auth and exposes sign-in, sign-out, and auth-state observation; the primary `enabled` flag remains false. The verified Primary Owner UID is pinned locally. The separate callable-backed organizer authorization flag is disabled by default.
- Trusted Cloud Functions source and organizer-management logic are present, including verified Google identity checks, owner-only management, invitations, and a permanent owner guard.
- `database.rules.v2.draft.do-not-deploy.json` is only a V2 rules draft. It is not safe to deploy; it does not preserve or define the legacy `/tournament_data` policy.
- Local unit tests cover organizer service behavior, mock the Auth bootstrap adapter, and statically inspect the draft. No Firebase Emulator, live Firebase project, database, or Auth account was used, and deployed authorization has not been tested.
- `/tournament_data` and existing browser LocalStorage were not accessed or changed.

The foundation must not be described as providing working or verified organizer authorization until the missing configuration is supplied, complete rules are reviewed, and Functions/rules are tested in the emulators and then separately approved for deployment.

## 1. Scope and findings

This plan is based on the checked-in application and configuration supplied by the user. No Firebase project, database, deployed rules, or production data were accessed. The implementation status above records the subsequent local-only foundation changes.

Supplied Firebase details:

- Project ID: `badminton-tournament-77d65`
- Realtime Database URL: `https://badminton-tournament-77d65-default-rtdb.europe-west1.firebasedatabase.app`
- Web App ID: `1:106946466020:web:ee4328d96f7e749a425cf1`
- Enabled providers: Google and Email/Password
- Legacy root: `/tournament_data` — must remain untouched
- New V2 root: `/badminton_app_v2`
- Existing rules are reported as expired; their current contents and effective access were not verified.

The existing application is a lightweight HTML/CSS/vanilla JavaScript app with no package manifest or bundler. `index.html` loads classic scripts in dependency order: `v2-storage.js`, `v2-model.js`, `v2-repository.js`, `v2-export.js`, then `v2-app.js`. The domain model uses a plain JSON-compatible store shaped as `{ tournaments: { [id]: tournament } }`.

The current asynchronous interface is in `v2-repository.js`. It provides `load()`, `save(store)`, `exportBackup()`, and `importBackup(text)`. Its only adapter, `createLocalStorageRepository`, wraps the synchronous `TournamentStorage` functions in async methods. `v2-storage.js` validates the application schema, reads and writes the `badmintonTournamentManagerV2` localStorage key, migrates schema-v1 local data to v2, and validates/imports versioned JSON backups.

### Exact localStorage use

- `v2-app.js` creates the sole production V2 repository instance: `TournamentRepository.createLocalStorageRepository()`.
- `v2-app.js` routes initial load, regular saves, backup export, and backup import through that repository. Its direct `TournamentStorage.parseBackup()` call validates a selected file before confirmation; it does not access browser storage.
- `v2-repository.js` obtains `window.localStorage` when no storage object is injected, then delegates to `TournamentStorage.load()` and `TournamentStorage.save()`.
- `v2-storage.js` is the persistence implementation that reads/writes the key. It also exposes import/export and schema validation independently of the adapter.
- The legacy `app.js` is separate and is not loaded by `index.html`. It must remain unchanged.

The app already awaits repository operations and shows loading, saving, and error states. It blocks form actions while saving and restores the last persisted in-memory snapshot on save failure. However, the current interface has no authentication, subscription/listener, cloud revision, or cross-device conflict mechanism.

`project-state.md` records that Firebase is not integrated and that all V2 data is currently local. The current branch is `master`; the worktree already contains unrelated uncommitted/new files. This plan adds no changes to those files.

## 2. Recommended Firebase services

Use only the supplied existing Firebase project and dedicated V2 root:

- Project: `badminton-tournament-77d65`
- Database URL: the supplied Europe-west1 Realtime Database URL
- Web App ID: the supplied Web App ID
- V2 root: `/badminton_app_v2`
- Do not read, write, migrate, or change the data under `/tournament_data`.

**Firebase Realtime Database** is the recommended database. The current store is already nested JSON and can remain under `/badminton_app_v2`; realtime listeners provide multi-device updates and transactions can implement revision-aware writes.

**Firebase Authentication** is needed for organizer sign-in and to distinguish organizers from public visitors in database rules. Use Google sign-in with the already-enabled provider as the primary organizer flow. Authenticate through Firebase Auth and use the resulting stable UID for authorization. Do not equate “signed in” with “organizer”: only the pinned Primary Owner UID and server-managed active organizer UIDs may read/write private V2 data. Email/Password is also enabled but is not needed for the minimum Google-first flow; it can remain unused unless a separate product requirement calls for it.

**Firestore is not needed.** No current query or relational requirement justifies a second database. A backend is not needed for tournament persistence itself, but the new requirement to manage organizers by email securely does require a small trusted Cloud Functions callable using the Admin SDK (or an equivalent trusted backend). Do not implement organizer promotion/removal in client code. App Check may be considered later as defense in depth, but does not replace Authentication or database rules. Firebase Hosting is optional.

The repository has no root package manifest or bundler. `v2-firebase.js` dynamically loads only the modular Firebase App and Auth SDKs for the temporary bootstrap. The complete Web App config is recorded in `firebase-config.js`. Authentication-only bootstrap does not require the Primary Owner UID; organizer authorization and all database/privileged features remain disabled until the verified UID and required security setup are complete. Firebase web config is public client configuration, not a server secret; rules and Auth are the access controls.

## 3. Data layout and repository boundary

Keep the domain model and calculations in `v2-model.js`. Store the canonical V2 data as JSON beneath the separate root, with operational metadata alongside it:

```text
/badminton_app_v2/
  snapshot/
    schemaVersion: 2
    revision: <integer>
    updatedAt: <ISO timestamp>
    private/
      tournaments: { ...existing V2 tournament records... }
    public/
      tournaments/
        <published-tournament-id>: { ...sanitized read-only projection... }
  organizerManagement/
    organizers/
      <firebase-auth-uid>: { email, active, addedAt }
    invitations/
      <server-generated-email-key>: { email, createdAt }
```

Keep canonical tournament data under `snapshot/private/tournaments`, preserving the existing tournament map shape and records. `snapshot/public/tournaments` is a separately generated projection containing only fields needed by the public dashboard and only tournaments intentionally published. It must not include drafts, administrator-only details, or data not intended for public display. Do not rely on rules to filter private fields from an object: Realtime Database read rules grant access to whole nodes, not field-level projections. The public subtree must contain no private records in the first place.

Do not put Firebase metadata into tournament domain objects. The adapter can assemble the existing `{ tournaments: ... }` store from `snapshot/private/tournaments` and validate it through `TournamentStorage.validateStore()` before rendering. Keep the existing JSON backup format and schema version. Store organizer-management records outside `snapshot` so tournament transactions cannot modify user roles.

Add a Firebase adapter that implements the repository contract and keep the LocalStorage adapter available and behavior-compatible. The Firebase adapter should:

- Resolve initial data asynchronously and surface read/write errors.
- Preserve `exportBackup()` and `importBackup(text)` behavior, validating fully before a write.
- Subscribe organizers to changes at `/badminton_app_v2/snapshot` and public visitors only to `/badminton_app_v2/snapshot/public`; provide unsubscribe/error handling.
- Use an expected revision when saving. A transaction at `/badminton_app_v2/snapshot` can atomically compare the revision and update canonical data plus its public projection together. Rules grant that node to the Primary Owner and currently active organizers only; the separate organizer registry is not included in the transaction. On mismatch, reject the save as a conflict, load the current remote snapshot, and require review/reapply rather than silently overwriting another device's changes.
- Validate the published projection and reject updates if projection generation or whole-snapshot validation fails.

This snapshot transaction favors correctness and atomic publication over per-tournament writes. It requires the complete private store to be readable/writable by organizers, which is appropriate for the organizer role but not public visitors. A plain `save(store)` of a stale full-store snapshot is unsafe for concurrent cloud edits even if the database write itself is atomic. Keep revision metadata in repository/app state, not in tournament domain records.

## 4. Google sign-in and access control

Provide a simple Google sign-in/sign-out flow using Firebase Authentication and the already-enabled Google provider. Popup sign-in is simplest for a desktop app; redirect sign-in can be selected if browser restrictions require it. Confirm the hosted app origin is an authorized Firebase Auth domain. Resolve auth state before enabling organizer controls. Unauthenticated visitors need no account and may read the public dashboard only. Hide or disable organizer controls in the UI for usability, but treat UI state as non-security: database rules must enforce permissions.

The designated Primary Owner is `iqbalnazirsumon@gmail.com`, permanently. Authorization must bind this verified Google identity to its Firebase Auth UID during a trusted bootstrap and pin that UID in server-side configuration/rules. Do not make the owner role a client-editable record or a removable organizer-list entry. If the account has not signed in yet, the project owner must verify the account and bootstrap its UID before enabling management.

Add an **Organizer Management** section to the app in a later implementation phase. Only the Primary Owner may add/remove additional organizers by Google email address. Additional organizers may manage tournaments but may not manage organizers or alter the Primary Owner. The owner UI should show the Primary Owner as permanent and offer no remove/demote action for that account.

Email-to-UID resolution and role assignment must be trusted, not performed by a browser email comparison. Recommended minimum secure design:

1. A small Firebase Cloud Functions callable endpoint uses the Admin SDK to manage organizer records. It accepts a Google email only when the caller's Auth UID matches the pinned Primary Owner UID. Additional organizers cannot call owner operations successfully.
2. The function resolves an existing verified Google account by email and stores its UID as active in `/badminton_app_v2/organizerManagement/organizers/{uid}`. It may create an invitation keyed by a server-generated safe key when the account has not signed in yet; after Google sign-in, a callable verifies the token's verified email matches that invitation before assigning the UID. Never accept a client-supplied UID/email association without checking it against Firebase Auth.
3. Realtime Database rules deny all client writes to `organizerManagement`. Reads of this registry are restricted to the Primary Owner or served through the owner-only callable. Cloud Functions Admin SDK operations are the only role-management write path.
4. Rules on `/badminton_app_v2/snapshot` permit read/write only for the pinned Primary Owner UID or an authenticated UID whose server-managed organizer record is active. Rules on `/snapshot/public/tournaments` permit public reads only; no public writes. Do not grant read/write at `/badminton_app_v2`, because it would include organizer management.
5. Rules default-deny unspecified V2 paths and validate the shape/version where feasible. Preserve the confirmed `/tournament_data` rule behavior exactly; if it cannot be confirmed, do not deploy. Authorization must be tested against the actual rules and functions; UI visibility is never the security boundary.

On removal, the trusted function sets the organizer inactive/removes its active record and revokes refresh tokens as appropriate. Rules must check current active membership on every protected request, so removal is not dependent solely on the client refreshing an ID token. Test listener cancellation and any token/session revocation delay.

Database rules should:

- Deny access by default.
- Allow public reads only under `/badminton_app_v2/snapshot/public/tournaments`.
- Allow read/write at `/badminton_app_v2/snapshot` only for the permanent owner UID or a currently active organizer from the server-managed registry.
- Deny client writes to `/badminton_app_v2/organizerManagement`; only the trusted Admin SDK function manages this data.
- Deny public writes to the public projection. Organizer writes should update it from canonical data only for intentionally published tournaments.
- Validate the schema version, required object shape, and permitted writes where Realtime Database rules can do so.

Do not grant public reads/writes at `/badminton_app_v2` or its private/organizer-management branches: parent grants expose descendants. Public read access at the exact `/snapshot/public/tournaments` node is intentional and limited to the sanitized projection. Do not put unpublished tournaments there. Keep public player/participant details to the minimum needed for display.

Any Google account that can authenticate remains a non-organizer unless it is the pinned Primary Owner or is marked active in the server-managed organizer registry. Test rules with unauthenticated, signed-in non-organizer, additional organizer, and Primary Owner identities. Verify that only the owner can add/remove organizers, additional organizers cannot promote themselves, and the owner cannot be removed/demoted by UI, function call, or direct database request.

## 5. Multi-device synchronization and conflict handling

After initial load, the Firebase adapter should listen for canonical snapshot changes at `/badminton_app_v2/snapshot`. When a remote update arrives and the local app has no pending save, validate it and refresh the rendered state. Public clients subscribe only to `/snapshot/public/tournaments`. Show sync status and distinguish connection loss, successful persistence, and conflict states. Unsubscribe when leaving cloud mode or signing out.

Two devices can edit the same snapshot at nearly the same time. A database transaction without a stale-version check does not prevent lost updates if each client submits its entire old store. Use a monotonically increasing revision and reject stale saves. The first release should prefer a visible conflict/reload-and-reapply workflow over automatic merging: merge semantics for scores, manual tie decisions, and playoff invalidation are business-sensitive. Consider per-tournament or per-category partitioning only if real usage warrants the added complexity.

The app currently mutates an in-memory store before saving and rolls back on failure. The cloud integration must keep that behavior from masking remote changes: do not replace a newer remote snapshot while a local save is in flight, and on a revision conflict show that the write was not accepted and offer to load the latest state.

## 6. Public visitor data, local data, and JSON backups

The existing V2 dashboard is rendered from local state and is not publicly hosted or shared. For a future public view, have the organizer publish an explicit tournament status/action that writes a sanitized projection to `/badminton_app_v2/snapshot/public/tournaments/{id}`. Public clients subscribe/read only that subtree. Updates to scores or other public-visible fields should refresh the projection atomically with the canonical private write. Unpublishing should remove the projection, not erase the canonical tournament. Public visibility must not grant access to private organizer data.

Do not automatically copy localStorage data to Firebase or clear/replace the local key. Keep the local adapter and its data intact during rollout. Before any cloud import, require the organizer to:

1. Export a JSON backup from the local adapter and retain the original file.
2. Select an explicit “import local backup to cloud” action while signed in.
3. Validate the complete backup with the existing parser and show its tournament/category counts before confirmation.
4. Write only to `/badminton_app_v2`, then read it back and validate it before reporting success.

Existing schema-v2 backups should round-trip unchanged; supported schema-v1 backups should continue through the existing migration. A failed validation, permission check, or write must leave both the local data and existing cloud snapshot untouched. Keep backup export available from both storage modes and clearly label whether the source is local or cloud data. Do not merge records implicitly or reuse the legacy `tournament_data` root.

For rollout, first test with synthetic data against the Realtime Database and Authentication emulators. Only after explicit approval should a later implementation point at the named Firebase project; do not use production tournament data for tests.

### Expired rules: safe replacement considerations

The user reports that the existing Realtime Database rules have expired. The actual deployed rules, their expiration expression, and present effective read/write access were not inspected. Do not assume expiry means either open access or denial; verify through the project owner in a separately approved rules review.

Realtime Database rules are deployed as a database-wide rules document, not independently to a subtree. Therefore, deploying rules for `/badminton_app_v2` can also change the effective permissions for `/tournament_data`, even if the V2 app never addresses that path. This creates a critical safety dependency:

1. Before any future rules deployment, the project owner must securely export/save the currently deployed complete rules and confirm the intended legacy `/tournament_data` policy.
2. Review the full rules document and history with the owner. Do not replace it with a V2-only rules file or guess the legacy policy.
3. Prepare one complete ruleset with default-deny behavior and narrowly scoped V2 branches. Preserve the confirmed effective legacy policy for `/tournament_data`; do not blindly copy a global expiration condition if it is what caused rules to expire. If the intended legacy policy cannot be established without changing access, stop and request an explicit decision.
4. Test the complete ruleset in the Realtime Database Emulator, including regression cases for `/tournament_data` and all V2 access roles.
5. Obtain explicit owner approval for the entire rules document and its potential effect on legacy clients. Only then could a separately authorized operator deploy it. No rules deployment is part of Phase 1.

If existing rules cannot be obtained or the legacy access policy cannot be confirmed, do not deploy replacement rules. Resolve this dependency with the project owner first. Expired rules are a project-level risk that may already affect the legacy app; this plan does not diagnose or repair that live state.

## 7. Files likely to change or be added

| File | Planned purpose |
|---|---|
| `v2-repository.js` | Preserve the async contract, provide explicit local/cloud adapter selection, and support change subscriptions/conflict metadata without moving business logic. |
| `v2-app.js` | Initialize the selected repository, add Google sign-in/sign-out, react to remote snapshots, surface sync/conflict states, publish a sanitized tournament view, label backup source, and gate an Organizer Management section to the Primary Owner. |
| `index.html` | Add minimal organizer authentication controls and the Organizer Management section; load the Firebase module/bootstrap without changing the framework. |
| `v2-storage.js` | Reuse existing validation and backup parsing; change only if a small separation is required to make validation explicitly independent of localStorage. Preserve schema-v2 and v1 migration behavior. |
| `v2-firebase.js` (new) | Initialize the Firebase Web SDK and implement the Realtime Database and Google Auth integration/adapter. Check current organizer membership and keep SDK/config setup separate from domain logic. |
| `firebase-config.js` (new, if not configured in module bootstrap) | Hold the public web-app configuration supplied by the project owner; never place service-account credentials here. |
| `functions/index.js` and `functions/package.json` (new) | Implement the small trusted Admin SDK callable(s) for owner-only add/remove and invitation claim. Pin and protect the Primary Owner UID; never ship Admin SDK credentials to the browser. |
| `database.rules.json` (new, only after full rules review) | Version-control the complete database rules document. Restrict snapshot reads/writes to owner/active organizers, keep organizer-management paths client-write-protected, allow only public projection reads, and preserve the confirmed legacy policy. |
| `firebase.json` (optional, new) | Needed only if an approved Firebase CLI workflow deploys Functions/rules; requires review of whole-database rules and deployment scope. |
| `tests/v2-repository.test.js` or existing repository tests | Verify adapter contract, errors, backup behavior, subscription teardown, and revision conflicts with a fake/injected transport. |
| Firebase Emulator rules/functions tests (new) | Verify owner-only organizer management, verified-email-to-UID binding, immutable owner, organizer tournament permissions, public-only reads, revocation, and no unintended change to `/tournament_data`. |

`v2-model.js`, `v2-export.js`, CSS, and the legacy `app.js` should not need changes for the initial adapter replacement. `project-state.md` should be updated only during the later implementation, not as part of this plan task.

## 8. Remaining implementation and test sequence

1. **Resolve prerequisites.** The full Firebase Web config has been supplied. Verify it against the project owner’s app settings, obtain the designated owner’s verified Firebase Auth UID, confirm the intended organizer Google accounts/UIDs (or custom-claim provisioning process), confirm public projection fields and publish/unpublish behavior, confirm the hosted origin for Google Auth, and obtain the current complete database rules plus intended `/tournament_data` access policy. Do not access or modify Firebase as part of this phase.
2. **Approve scope and select cloud-mode behavior.** Confirm the project/database details above, public projection, organizer allowlisting, and conflict UX. Keep localStorage as the default until explicit cloud enablement.
3. **Define and test the repository contract.** Specify load/save/import/export, revision/conflict behavior, listener lifecycle, and Auth state. Add tests against the current LocalStorage adapter first; preserve all current local data behavior and migrations.
4. **Implement/test adapter against emulators.** Verify validation, imports, backups, subscriptions, failure reporting, and stale-revision conflict handling with synthetic data only.
5. **Bootstrap the Primary Owner safely.** Confirm the Google account has signed in, verify its Firebase Auth UID and Google-verified email through a trusted process, then pin that UID in protected Function configuration and Realtime Database rules. Do not initialize a removable owner entry in the client-managed organizer list.
6. **Implement trusted organizer functions and rules.** Test owner-only add/remove by email, existing-account verification, pending invitation claim, additional-organizer denial, owner immutability, immediate membership revocation, and direct unauthorized database/function requests. Test signed-out, ordinary signed-in, organizer, and Primary Owner cases.
7. **Add Google Auth UI and Organizer Management section.** Show add/remove controls only to the authenticated Primary Owner; display the Primary Owner as permanent and prevent their removal in the UI. Keep database rules and callable authorization as the actual enforcement.
8. **Design complete replacement rules safely.** Using the owner-provided existing rules, create one reviewed complete ruleset. Emulator-test public projection access, V2 private access, organizer management denial, and legacy-path regression behavior before any live deployment.
9. **Test two-device synchronization.** Verify listener updates, offline/reconnect behavior, simultaneous edits, and clear conflicts without silent overwrites.
10. **Test local-to-cloud import without altering local storage.** Import a synthetic backup to the V2 emulator root only; read it back and validate. Cover invalid/unsupported backup and cloud write failure.
11. **Run regressions.** Run `node --test`, syntax checks, emulator rules/functions tests, and isolated browser workflows for tournament scoring, standings, playoffs, sync, auth, organizer management, and backups. Verify no V2 operation targets `/tournament_data`.
12. **Only after separate explicit approvals**, configure the client for the existing Firebase project and deploy reviewed Functions and the complete ruleset. No Firebase access, rules change, account creation, data migration, or deployment is part of Phase 1.

## 9. Current limitations and cautions

- Authentication-only bootstrap is enabled; it requires only the complete Firebase Web Auth config and does not require the Primary Owner UID. Mocked SDK tests verify the initialization path and restricted API surface, but the app has not been run against the remote SDK and no Google sign-in was performed. Confirm the hosting domain is authorized before interactive sign-in.
- Bootstrap loads only Firebase App/Auth; it does not initialize Realtime Database or Functions and exposes no organizer-management or privileged callable methods.
- The new Cloud Functions package has not been installed, built, deployed, or run in an emulator. Confirm the project can host Functions and meet its billing/region requirements.
- Organizer role operations use a trusted Functions service in source, but this implementation is not yet a deployed or operational security boundary. Do not claim active authorization.
- The rules draft pins the supplied owner UID but permits nothing for legacy `/tournament_data`. It is not deployable as the complete database ruleset. Obtain the current full rules and owner-confirmed legacy policy before preparing any replacement.
- Emulator and browser authentication tests were not run. The available validation is Node unit testing plus a static JSON/rules-draft check; those do not prove Firebase Rules or callable security.
- The cloud tournament repository, snapshot persistence, public projection publishing, multi-device synchronization, and local-to-cloud migration are not implemented. Tournament functionality and backups continue using LocalStorage.
- The supplied Primary Owner UID is pinned in Functions and the draft rules. Verify the complete rules in emulators before deployment. The email alone is not an authorization identity.
- Firebase project owners/admins retain ultimate control over rules and Functions; application logic cannot prevent privileged project administrators from changing roles or deleting the underlying account.
- Concurrent cloud edits still require revision checks before any cloud repository is enabled. The current async `save()` API does not provide synchronization or conflict resolution.
- No Firebase project, database, deployed rules, or production data was accessed. The legacy `app.js`, legacy `/tournament_data`, and browser LocalStorage were not changed.
