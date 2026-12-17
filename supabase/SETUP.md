# Supabase setup and verification

## Status

Supabase is the selected cloud persistence platform in source. Firebase files
remain in the repository for a future disposition decision, but Firebase is
not loaded by `index.html`.

`supabase-config.js` contains non-empty public client configuration: a project
URL and publishable/anon key. That does **not** prove that the configured
project is the intended production project, that migrations were applied, or
that Auth/RLS/Realtime settings match this repository.

The owner reports that Supabase Free and production hosting are used. The
production project, plan, deployed commit, migration history, Auth settings,
RLS policies, grants, Realtime publication and backup state have not been
independently verified.

Do not apply migrations to production from this document alone. Verify in an
isolated local stack or staging project first, compare production metadata
read-only, take a backup, and obtain separate production approval.

No service-role key or database password belongs in frontend code, chat, or
the repository.

## Migrations

Apply migrations in filename order:

1. `20260120000000_initial.sql`
2. `20260120000001_backend.sql`
3. `20261203000000_harden_app_private_exec.sql`
4. `20261216000000_fix_scorer_request_review.sql`
5. `20261217000000_fixed_match_league.sql`

The fourth migration was prepared during Phase 1 on 2026-12-16. It fixes
scorer-request review by mapping client actions `approve`/`reject` to stored
statuses `approved`/`rejected`, deduplicates tournament IDs and limits an
approval to 100 tournaments. It has not been applied to production by the
Phase 1 work. Do not assume the deployed database matches the repository.

The fifth migration was prepared during Phase 2. It makes no table, column or
RLS change: Fixed-Match League fields already round-trip in JSONB, with league
matches retaining table stage `group` and match JSON `groupId: "league"`. It
replaces semantic functions for fixed/policy-v2 validation, status-aware
standings, safe public projection, league champion calculation and assigned
scorer submission. It has not been applied to production.

## Create and configure a staging project

1. Create a separate Supabase staging project. Keep it on the Free plan unless
   a paid plan is explicitly approved.
2. In **Authentication → Providers → Google**, enable Google using OAuth
   credentials intended for staging. Keep secrets in the Dashboard only.
3. Add the staging/local app origins to Google OAuth JavaScript origins and
   Supabase Auth redirect URLs.
4. For a staging build, copy that project's URL and publishable/anon key into
   the staging copy of `supabase-config.js`. These are public client values;
   never use `service_role` or a database password there.
5. Apply all migrations in order through the Supabase CLI or Dashboard SQL
   Editor.
6. Run the pgTAP suite and the role/device checks below before considering
   any production change.

## Bootstrap the primary owner

Sign in once with the intended owner Google account, then copy that user's
Supabase UUID from **Authentication → Users**. In the SQL Editor, replace both
placeholders and run:

```sql
insert into app_private.user_roles(user_id, role)
select id, 'owner'
from auth.users
where id = 'REPLACE-WITH-SUPABASE-USER-UUID'::uuid
  and lower(email) = lower('REPLACE-WITH-OWNER-EMAIL')
  and email_confirmed_at is not null
  and exists (
    select 1 from auth.identities
    where user_id = auth.users.id and provider = 'google'
  )
on conflict (user_id) do nothing;
```

Verify the owner row:

```sql
select r.user_id, r.role, u.email
from app_private.user_roles r
join auth.users u on u.id = r.user_id
where r.role = 'owner';
```

This is a Dashboard-only bootstrap. No public RPC can create an owner.

## Local verification

Install the Supabase CLI, start its local stack, then run:

```bash
supabase start
supabase test db
supabase stop --no-backup
```

`supabase/tests/rls.test.sql` plans **82 pgTAP assertions**. It covers private
schema/function permissions, owner/organizer/scorer/visitor roles, direct-write
denial, invitations, revocation, scorer-request approval and rejection,
duplicate tournament IDs in an approval, score validation/persistence,
full-store save behaviour, public projection privacy, champion/tie projection,
deleted-tournament cleanup and Fixed-Match League validation/standings/
projection/champion behaviour.

Diagnostic SQL files live under `supabase/diagnostics/`, outside the
`supabase test db` path, and are not part of the pgTAP suite.

GitHub Actions CI is prepared to run `supabase start` and `supabase test db`
on pushes to `main`, `phase-1/**`, `phase-2/**` and pull requests. CI has not
verified the Phase 2 branch until GitHub authentication allows it to be pushed.

The private-function hardening migration assumes migrations run as the
`postgres` role/function owner. If staging uses another migration owner,
review and adjust the default-privilege target role before applying it.

## Staging acceptance checks

Before production approval, verify with separate owner, organizer, scorer and
visitor Google accounts:

- Google sign-in and redirect URLs for the exact staging origin.
- Anonymous users can read only published projections and cannot read
  unpublished tournaments, private tables or management data.
- Organizers cannot manage other organizers.
- Scorer invitations, requests, approval, rejection, assignment boundaries and
  revocation while sessions remain open.
- Valid, invalid, duplicate and concurrent score submissions.
- Whole-store save conflicts and Realtime updates in two browsers/devices.
- Offline/reconnect behaviour and the documented pause/reload recovery path.
- JSON backup export/import and restore into staging.
- Published projection content and privacy, especially participant names.
- Fixed-Match League save/load, public overall standings, suspended/cancelled
  partial-score suppression and assigned-scorer completed-win submission.
- Migration history, RLS policies, function grants and Realtime publication
  match the repository.

## Data migration and backups

Before switching any frontend configuration:

1. Export a current V2 JSON backup from the existing application.
2. Import it into staging, not production.
3. Compare tournament counts, categories, entrants, groups, fixtures, games,
   standings, playoffs, courts and times.
4. Keep Firebase source and data unchanged until migration acceptance and
   rollback testing finish.
5. Store backups outside Supabase. Free projects have no automatic database
   backups according to the limits previously checked for this project;
   recheck current Supabase documentation before relying on that statement.

## Free-plan cautions

Free-plan limits, inactivity pausing, egress, Realtime quotas and backup
behaviour can change. Check current Supabase pricing and Realtime limits
before a tournament. Free tier has no uptime SLA, and project pausing can
interrupt service.

## Production checklist

Production work requires separate approval after staging passes:

- Identify production host, URL and deployed commit.
- Compare production migration history, Auth, RLS, grants and Realtime
  settings read-only against the repository.
- Confirm a recent external backup and rehearse restore in staging.
- Apply only reviewed migrations, in order, during an agreed window.
- Run production smoke tests for owner, organizer, scorer and anonymous
  access.
- Record the deployed commit and migration state in `project-state.md`.
- Keep Firebase until its rollback/archive/removal decision is explicit.
