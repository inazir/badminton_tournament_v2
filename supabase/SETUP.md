# Supabase Free setup

## Status

The frontend now selects Supabase only. Firebase files remain in the repository
for rollback but are not loaded by `index.html`. The Supabase project URL and
publishable `anon` key are intentionally blank in `supabase-config.js`.
Migrations and database tests have not run here. Do not switch production
traffic until staging verification passes.

The migration stores tournament entities in relational tables and rebuilds the
existing V2 JSON shape inside trusted SQL functions. Scoring rules and less
structured tournament settings remain JSONB fields. No service-role key belongs
in frontend code.

## Create and configure project

1. Create a Supabase project on the Free plan. Do not enable billing upgrades,
   paid compute, custom domains, branching, or Point-in-Time Recovery.
2. In **Authentication → Providers → Google**, enable Google and add the OAuth
   client ID and secret from Google Cloud. Keep the secret in Dashboard only.
3. Add the existing app origin to Google OAuth JavaScript origins and Supabase
   Auth redirect URLs. Add local development origin while testing.
4. Copy the project URL and publishable `anon` key from **Project Settings →
   API** into `supabase-config.js`. These two values are public client
   configuration. Never use `service_role` or a database password there.
5. Apply both SQL files in `supabase/migrations/` through the Dashboard SQL
   Editor or Supabase CLI. Do not point production traffic at the project yet.

## Bootstrap Primary Owner

Sign in once with `iqbalnazirsumon@gmail.com`, then copy that user's Supabase
UUID from **Authentication → Users**. In the SQL Editor, replace the UUID below
and run:

```sql
insert into app_private.user_roles(user_id, role)
select id, 'owner'
from auth.users
where id = 'REPLACE-WITH-SUPABASE-USER-UUID'::uuid
  and lower(email) = 'iqbalnazirsumon@gmail.com'
  and email_confirmed_at is not null
  and exists (
    select 1 from auth.identities
    where user_id = auth.users.id and provider = 'google'
  )
on conflict (user_id) do nothing;
```

Verify one row was inserted:

```sql
select r.user_id, r.role, u.email
from app_private.user_roles r
join auth.users u on u.id = r.user_id
where r.role = 'owner';
```

This is a Dashboard-only bootstrap. No public RPC can create an Owner.

## Migrate Firebase data

1. Before switching frontend configuration, sign in to the existing Firebase
   app as an authorized manager and export a V2 JSON backup.
2. Configure and test Supabase on a local copy of the static site.
3. Sign in as the bootstrapped Owner, select cloud storage, and import the V2
   backup file. The database transaction normalizes the tournament entities.
4. Compare tournament counts, categories, schedules, games, standings, and
   playoff results before any production switch.
5. Keep Firebase project data and the Firebase source files unchanged until
   migration acceptance and rollback testing finish.

## Local verification

Install the Supabase CLI, start its local stack, then run:

```powershell
supabase start
supabase test db
```

`supabase/tests/rls.test.sql` creates separate Owner, Organizer, Scorer, and
Visitor identities. It tests protected roles, direct-write denial, invitations,
revocation events, score validation, normalized score persistence, and public
reads, champion projection, manual tie order, deleted-tournament assignment
cleanup, and private-function permissions. It contains 48 assertions.
Use two independent authenticated clients to verify score conflicts and live
revocation before production use.

The incremental private-function migration revokes execution from client roles.
It also removes PostgreSQL's global default `PUBLIC` execution grant for new
functions created by `postgres`; grant access explicitly to any new public RPC.
This assumes migrations run as `postgres`, the current function owner.
If staging uses another migration owner, change the target role accordingly.

## Free-plan limits checked 2026-01-20

- Database: 500 MB; Auth: 50,000 monthly active users.
- Realtime: 2 million messages per month, 200 concurrent connections, and 100
  messages per second.
- Egress: 5 GB uncached plus 5 GB cached; Storage: 1 GB.
- Up to two active Free projects. Projects can pause after one week of
  inactivity.
- Free projects have no automatic database backups. Export backups regularly
  and store them outside Supabase.

Limits can change. Check [Supabase pricing](https://supabase.com/pricing) and
[Realtime limits](https://supabase.com/docs/guides/realtime/limits) before
production. Free tier has no uptime SLA; project pausing can interrupt service.

## Production switch checklist

- Run database tests against a Free staging project and confirm all 25 assertions.
- Test Google login with separate Owner, Organizer, Scorer, and Visitor accounts.
- Test scorer assignment boundaries, valid and invalid scores, two concurrent
  score submissions, and revocation while a scorer session stays open.
- Verify public users cannot read unpublished tournaments or management data.
- Confirm Realtime synchronization in two browsers and test Firebase backup
  restore before changing the existing hosting site's scripts.
- Keep a recent V2 JSON export. Do not delete Firebase or deploy this migration
  until every check passes.
