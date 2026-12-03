# Firebase Authorization and Security Audit

**Review date:** 2026-12-03
**Reviewed commit:** `8bf48c06` (`feat: add tournament fixture PDF export`)
**Scope:** Read-only review of the working tree, Firebase configuration and rules, Cloud Functions, and authorization tests. No authorization tests or emulator suites were run for this review.

## Executive verdict

**Production readiness: Not ready.**

The server-side identity checks and client-write restrictions provide a sound basis for authorization. Production deployment is not configured in this repository: the V2 client is disabled, Functions reject non-demo environments, and there is no production Firebase CLI configuration or deployable rules file. The draft rules must not be treated as deployed. The proposed-rules test also references a deleted file.

## A. Current security architecture

- The application uses Firebase Authentication with Google as the accepted provider for organizer operations.
- Functions derive identity from the authenticated callable context, including UID, provider, email, and email-verification state. They do not use client-supplied organizer IDs as proof of identity.
- The Primary Owner check binds the configured UID to the exact normalized, verified Google email. A mismatched UID or email is rejected.
- Other organizers are looked up in the server-managed organizer registry by authenticated UID and checked for active status.
- Unauthenticated users receive visitor access. Public tournament projections are readable; private snapshots and organizer management data are restricted. The browser defaults to local storage, and role changes are based on server responses.
- Cloud features remain disabled in the current V2 client configuration. Therefore this repository does not currently establish a production Firebase runtime.

Relevant code:

- `firebase-config.js:1-16`
- `v2-firebase.js:82-85`
- `v2-app.js:2272-2293`
- `functions/organizer-service.js:32-84`

## B. Realtime Database rules

### Repository rules and deployment status

`database.rules.v2.draft.do-not-deploy.json` is the draft rules file used for emulator review. It is not a production rules file. No `firebase.json` or `.firebaserc` exists to select production rules or a production project. The deployed rules in the Firebase console were not independently inspected.

The draft rules:

- Permit anonymous reads only from the public tournament projection.
- Restrict private snapshot reads to the Primary Owner or an active organizer.
- Deny client writes to private snapshot and organizer-management paths.
- Restrict organizer-management reads to the owner.
- Do not expose the legacy `tournament_data` path.

These client-side write denials are important because Admin SDK writes bypass Realtime Database rules. Functions must enforce authorization themselves.

Tournament records, categories, fixtures, and results are stored within the private snapshot. Clients cannot create, update, or delete them directly. An authenticated active organizer can submit a validated snapshot through the server Function; the database rules do not provide per-entity permissions inside that snapshot. Organizer identity records are managed server-side.

The deleted `database.rules.v2.proposed.do-not-deploy.json` was recovered from Git history. It is not active. It used the prior owner UID and broadly denied root access while allowing explicitly configured read paths.

**Do not deploy the draft or recovered proposed rules without a reviewed production configuration and emulator validation.**

## C. Pending worktree changes

The following changes were present during the audit and were not modified:

| File | Observed intent | Assessment |
|---|---|---|
| `database.rules.v2.draft.do-not-deploy.json` | Updates the configured Primary Owner UID in draft rules. | Not production rules; verify owner identity before any deployment. |
| `database.rules.v2.proposed.do-not-deploy.json` | Deleted proposed rules file. | Deletion leaves an emulator test referring to a missing file. |
| `firebase-config.js` | Updates the Primary Owner UID; V2 cloud remains disabled. | Safe only if the UID is verified; does not configure production. |
| `functions/organizer-service.js` | Updates the server-side Primary Owner UID. | Owner authorization still checks UID and verified email. |
| `emulator-tests/authorization.test.js` | Updates owner test identity and related authorization assertions. | Test source only; not executed in this review. |
| `tests/organizer-service.test.js` | Adds identity-mismatch and invitation-verification cases. | Test source only; not executed in this review. |
| `tests/v2-model.test.js` | Adds tournament workflow tests. | Not authorization logic. |

Unrelated uncommitted files and generated artifacts were left untouched.

## D. Cloud Functions and Admin SDK

Organizer-sensitive operations are exposed through callable Functions in `functions/index.js` and implemented in `functions/organizer-service.js` and `functions/tournament-service.js`:

- `getOrganizerAccess` derives the caller's role from authenticated identity and the server-managed registry.
- `listOrganizers` requires Primary Owner authorization.
- `manageOrganizer` requires Primary Owner authorization and validates organizer input.
- Invitation claiming requires an authenticated, verified Google identity and a valid server-side invitation.
- Snapshot reads require owner or active-organizer access.
- Snapshot writes require active-organizer access and recheck authorization during the database transaction.

The Functions use Firebase Admin SDK operations. Admin SDK access is not protected by database rules, so the server-side checks are essential. The reviewed service paths perform those checks and validate snapshot data before writing. No hardcoded service-account private key was identified in the reviewed files. No secret values are included in this report.

Relevant code:

- `functions/index.js:10-35`
- `functions/organizer-service.js:64-84`
- `functions/organizer-service.js:204-248`
- `functions/tournament-service.js:68-107`

## E. Authorization test coverage

No authorization unit or emulator tests were executed during this review. “Covered but not recently executed” means test code exists; it does not mean the tests passed.

| # | Scenario | Coverage |
|---|---|---|
| 1 | Unauthenticated read access | Covered but not recently executed: emulator tests exercise private/public reads. |
| 2 | Unauthenticated write access | Covered but not recently executed: emulator tests exercise denied client writes. |
| 3 | Authenticated non-organizer access | Covered but not recently executed: service and emulator tests exercise visitor/unauthorized roles. |
| 4 | Authorized organizer access | Covered but not recently executed: service and emulator tests exercise authorized reads/writes. |
| 5 | Cross-organizer access | Unclear: no explicit cross-organizer resource-isolation case was identified. |
| 6 | Ownership changes or impersonation attempts | Covered but not recently executed for UID/email mismatch; direct ownership-field mutation is not separately demonstrated. |
| 7 | Unauthorized tournament creation | Covered but not recently executed at the private snapshot write boundary; no separate entity-level creation case was identified. |
| 8 | Unauthorized tournament modification/deletion | Covered but not recently executed at the private snapshot write boundary; deletion is not separately exercised. |
| 9 | Unauthorized category, fixture, and result changes | Covered but not recently executed by the broad private-snapshot write denial; no separate field-level cases were identified. |
| 10 | Invalid or malformed payloads | Covered but not recently executed: service tests exercise snapshot validation and invalid inputs. |

The deleted proposed-rules test is not currently runnable against the working tree:

- `emulator-tests/proposed-rules.test.js:10` reads the deleted proposed rules file.
- `emulator-tests/proposed-rules.test.js:22` uses the former owner UID.

## F. Security findings

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟡 MEDIUM | `firebase-config.js`; `functions/firebase-environment.js`; missing `firebase.json` / `.firebaserc` | `1-16`; `3-16`; N/A | No deployable production Firebase configuration or rules selection exists. V2 remains disabled/demo-only, so production authorization cannot be established from this repository. | 10/10 |
| 2 | ⚪ LOW | `emulator-tests/proposed-rules.test.js` | `10`, `22` | The test refers to a deleted proposed rules file and a stale owner UID, so it cannot validate the current draft. | 9/10 |

### Finding 1 — No production authorization deployment configuration

**What could go wrong:** Production deployment could proceed without a reviewed rules file/project selection, or the demo-only protections could be mistaken for production readiness. The repository currently blocks that path rather than enabling a production deployment.

**Recommended correction:** Add an explicit production configuration and reviewed production rules only after verifying the owner identity. Validate rules and Functions against the emulator and require a controlled deployment gate.

### Finding 2 — Obsolete proposed-rules test

**What could go wrong:** The test suite cannot validate the deleted rules file and may fail before providing useful authorization coverage.

**Recommended correction:** Remove or update the obsolete test so it targets the single reviewed rules file and current owner identity.

### Additional deployment note

`app.js` contains a separate legacy Firebase configuration and direct database access. It is not loaded by the current `index.html` V2 entrypoint. Keep it excluded from V2 deployments or audit it separately before serving it.

Firebase client configuration contains public client identifiers; these are not equivalent to service-account credentials. No credential values are reproduced here.

## G. Production readiness

**Not ready.** Server-side authorization and draft client-write restrictions look sound, but production configuration and deployable rules are absent. The draft is explicitly marked not to deploy, Functions are demo-only, and authorization suites have not been executed for this review.

## H. Recommended next steps

1. Verify the Primary Owner UID and email through the trusted identity source.
2. Define separate production Firebase project/configuration and reviewed production rules.
3. Keep Admin SDK writes behind the existing server-side authorization checks.
4. Repair or remove the test that references deleted proposed rules and the stale owner UID.
5. Run the organizer-service tests and focused Realtime Database emulator authorization tests before controlled deployment.
