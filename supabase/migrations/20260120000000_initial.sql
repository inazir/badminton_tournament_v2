create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists app_private.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'organizer', 'scorer'))
);

create table if not exists app_private.organizer_invitations (
  email text primary key,
  invited_by uuid not null references auth.users(id),
  expires_at timestamptz not null
);

create table if not exists app_private.scorer_invitations (
  email text primary key,
  invited_by uuid not null references auth.users(id),
  tournament_ids text[] not null check (cardinality(tournament_ids) > 0),
  expires_at timestamptz not null
);

create table if not exists app_private.scorer_requests (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  status text not null check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz
);

create table if not exists app_private.scorer_assignments (
  user_id uuid not null references auth.users(id) on delete cascade,
  tournament_id text not null,
  assigned_by uuid not null references auth.users(id),
  primary key (user_id, tournament_id)
);

create table if not exists public.tournament_state (
  singleton boolean primary key default true check (singleton),
  revision bigint not null default 0 check (revision >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.tournament_events (
  id bigint generated always as identity primary key,
  revision bigint not null,
  tournament_id text,
  created_at timestamptz not null default now()
);

create table if not exists public.scorer_access_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  event text not null check (event = 'revoked'),
  created_at timestamptz not null default now()
);

create table if not exists public.tournaments (
  id text primary key,
  name text not null,
  status text not null check (status in ('draft', 'published', 'completed', 'archived')),
  start_date text not null default '',
  end_date text not null default '',
  description text not null default '',
  courts jsonb not null default '{}'::jsonb
);

create table if not exists public.categories (
  tournament_id text not null references public.tournaments(id) on delete cascade,
  id text not null,
  name text not null,
  type text not null check (type in ('singles', 'doubles')),
  settings jsonb not null,
  primary key (tournament_id, id)
);

create table if not exists public.participants (
  tournament_id text not null,
  category_id text not null,
  id text not null,
  name text not null,
  primary key (tournament_id, category_id, id),
  foreign key (tournament_id, category_id) references public.categories(tournament_id, id) on delete cascade
);

create table if not exists public.teams (
  tournament_id text not null,
  category_id text not null,
  id text not null,
  name text not null,
  player_ids text[] not null default '{}',
  primary key (tournament_id, category_id, id),
  foreign key (tournament_id, category_id) references public.categories(tournament_id, id) on delete cascade
);

create table if not exists public.tournament_groups (
  tournament_id text not null,
  category_id text not null,
  id text not null,
  name text not null,
  entrant_ids text[] not null default '{}',
  primary key (tournament_id, category_id, id),
  foreign key (tournament_id, category_id) references public.categories(tournament_id, id) on delete cascade
);

create table if not exists public.fixtures (
  tournament_id text not null,
  category_id text not null,
  id text not null,
  data jsonb not null,
  primary key (tournament_id, category_id, id),
  foreign key (tournament_id, category_id) references public.categories(tournament_id, id) on delete cascade
);

create table if not exists public.matches (
  tournament_id text not null,
  category_id text not null,
  stage text not null check (stage in ('group', 'playoff')),
  id text not null,
  data jsonb not null,
  primary key (tournament_id, category_id, stage, id),
  foreign key (tournament_id, category_id) references public.categories(tournament_id, id) on delete cascade
);

create table if not exists public.match_games (
  tournament_id text not null,
  category_id text not null,
  stage text not null,
  match_id text not null,
  game_number integer not null check (game_number > 0),
  score_one numeric,
  score_two numeric,
  data jsonb not null,
  primary key (tournament_id, category_id, stage, match_id, game_number),
  foreign key (tournament_id, category_id, stage, match_id)
    references public.matches(tournament_id, category_id, stage, id) on delete cascade
);

create table if not exists public.published_tournaments (
  tournament_id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create or replace function public.is_tournament_manager()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app_private.user_roles r
    where r.user_id = auth.uid() and r.role in ('owner', 'organizer')
  ) and exists (
    select 1 from auth.users u
    where u.id = auth.uid() and u.email_confirmed_at is not null
      and exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'google')
  );
$$;

create or replace function public.is_assigned_scorer(p_tournament_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app_private.scorer_assignments a
    where a.user_id = auth.uid() and a.tournament_id = p_tournament_id
  ) and exists (
    select 1 from auth.users u
    where u.id = auth.uid() and u.email_confirmed_at is not null
      and exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'google')
  );
$$;

alter table public.profiles enable row level security;
alter table public.tournament_state enable row level security;
alter table public.tournament_events enable row level security;
alter table public.scorer_access_events enable row level security;
alter table public.tournaments enable row level security;
alter table public.categories enable row level security;
alter table public.participants enable row level security;
alter table public.teams enable row level security;
alter table public.tournament_groups enable row level security;
alter table public.fixtures enable row level security;
alter table public.matches enable row level security;
alter table public.match_games enable row level security;
alter table public.published_tournaments enable row level security;

create policy profile_self_read on public.profiles for select to authenticated
  using (user_id = (select auth.uid()));
create policy profile_self_insert on public.profiles for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy profile_self_update on public.profiles for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy managers_read_tournament_state on public.tournament_state for select to authenticated
  using (public.is_tournament_manager());
create policy managers_read_tournament_events on public.tournament_events for select to authenticated
  using (public.is_tournament_manager());
create policy scorers_read_assigned_tournament_events on public.tournament_events for select to authenticated
  using (public.is_assigned_scorer(tournament_id));
create policy scorer_reads_own_access_events on public.scorer_access_events for select to authenticated
  using (user_id = (select auth.uid()));
create policy managers_read_tournaments on public.tournaments for select to authenticated
  using (public.is_tournament_manager());
create policy managers_read_categories on public.categories for select to authenticated
  using (public.is_tournament_manager());
create policy managers_read_participants on public.participants for select to authenticated
  using (public.is_tournament_manager());
create policy managers_read_teams on public.teams for select to authenticated
  using (public.is_tournament_manager());
create policy managers_read_groups on public.tournament_groups for select to authenticated
  using (public.is_tournament_manager());
create policy managers_read_fixtures on public.fixtures for select to authenticated
  using (public.is_tournament_manager());
create policy managers_read_matches on public.matches for select to authenticated
  using (public.is_tournament_manager());
create policy managers_read_games on public.match_games for select to authenticated
  using (public.is_tournament_manager());
create policy public_read_published on public.published_tournaments for select to anon, authenticated
  using (true);

revoke all on public.profiles, public.tournament_state, public.tournament_events, public.scorer_access_events,
  public.tournaments, public.categories, public.participants, public.teams,
  public.tournament_groups, public.fixtures, public.matches, public.match_games,
  public.published_tournaments from anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select on public.tournament_state, public.tournament_events, public.scorer_access_events, public.tournaments,
  public.categories, public.participants, public.teams, public.tournament_groups,
  public.fixtures, public.matches, public.match_games to authenticated;
grant select on public.published_tournaments to anon, authenticated;

create or replace function app_private.require_google_user()
returns table (user_id uuid, email text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '28000';
  end if;
  return query
    select u.id, lower(u.email)
    from auth.users u
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
      and exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'google');
  if not found then
    raise exception 'A verified Google sign-in is required.' using errcode = '42501';
  end if;
end;
$$;

create or replace function app_private.require_manager()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare caller uuid;
begin
  select user_id into caller from app_private.require_google_user();
  if not exists (
    select 1 from app_private.user_roles r
    where r.user_id = caller and r.role in ('owner', 'organizer')
  ) then
    raise exception 'Organizer access is required.' using errcode = '42501';
  end if;
  return caller;
end;
$$;

create or replace function app_private.require_owner()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare caller uuid;
begin
  select user_id into caller from app_private.require_google_user();
  if not exists (
    select 1 from app_private.user_roles r where r.user_id = caller and r.role = 'owner'
  ) then
    raise exception 'Only the Primary Owner can manage organizers.' using errcode = '42501';
  end if;
  return caller;
end;
$$;

create or replace function public.get_access()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid;
  caller_email text;
  caller_role text;
  ids text[];
begin
  select user_id, email into caller, caller_email from app_private.require_google_user();
  select role into caller_role from app_private.user_roles where user_id = caller;
  if caller_role = 'owner' then return jsonb_build_object('role', 'primary-owner', 'email', caller_email); end if;
  if caller_role = 'organizer' then return jsonb_build_object('role', 'organizer', 'email', caller_email); end if;
  if caller_role = 'scorer' then
    select coalesce(array_agg(tournament_id), '{}'::text[]) into ids
      from app_private.scorer_assignments where user_id = caller;
    return jsonb_build_object('role', 'scorer', 'email', caller_email, 'tournamentIds', to_jsonb(ids));
  end if;
  return jsonb_build_object('role', 'visitor', 'email', caller_email);
exception when sqlstate '28000' then
  return jsonb_build_object('role', 'visitor');
end;
$$;

create or replace function public.list_organizers()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare caller uuid; result jsonb;
begin
  caller := app_private.require_owner();
  select jsonb_build_object(
    'organizers', coalesce((
      select jsonb_agg(jsonb_build_object('uid', u.id, 'email', u.email))
      from app_private.user_roles r join auth.users u on u.id = r.user_id
      where r.role = 'organizer'
    ), '[]'::jsonb),
    'invitations', coalesce((
      select jsonb_agg(jsonb_build_object('email', email, 'expiresAt', expires_at))
      from app_private.organizer_invitations where expires_at > now()
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

create or replace function public.manage_organizer(p_action text, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare caller uuid; normalized text;
begin
  caller := app_private.require_owner();
  normalized := lower(trim(p_email));
  if normalized is null or length(normalized) > 254
     or normalized !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Enter a valid Google account email.' using errcode = '22023';
  end if;
  if p_action = 'add' then
    insert into app_private.organizer_invitations(email, invited_by, expires_at)
    values (normalized, caller, now() + interval '7 days')
    on conflict (email) do update set invited_by = excluded.invited_by, expires_at = excluded.expires_at;
  elsif p_action = 'remove' then
    delete from app_private.organizer_invitations where email = normalized;
    delete from app_private.user_roles r using auth.users u
      where r.user_id = u.id and r.role = 'organizer' and lower(u.email) = normalized;
  else
    raise exception 'Invalid organizer action.' using errcode = '22023';
  end if;
  return jsonb_build_object('success', true);
end;
$$;

create or replace function public.claim_organizer_invitation()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare caller uuid; caller_email text; invitation app_private.organizer_invitations%rowtype;
begin
  select user_id, email into caller, caller_email from app_private.require_google_user();
  perform pg_advisory_xact_lock(hashtextextended(caller_email, 0));
  select * into invitation from app_private.organizer_invitations
    where email = caller_email for update;
  if not found or invitation.expires_at <= now() then
    return jsonb_build_object('claimed', false);
  end if;
  if exists (select 1 from app_private.user_roles where user_id = caller) then
    return jsonb_build_object('claimed', false);
  end if;
  insert into app_private.user_roles(user_id, role) values (caller, 'organizer')
    on conflict (user_id) do update set role = 'organizer'
    where app_private.user_roles.role <> 'owner';
  delete from app_private.organizer_invitations where email = caller_email;
  return jsonb_build_object('claimed', true);
end;
$$;

create or replace function public.invite_scorer(p_email text, p_tournament_ids text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare caller uuid; normalized text;
begin
  caller := app_private.require_manager();
  normalized := lower(trim(p_email));
  insert into public.tournament_state(singleton) values (true) on conflict do nothing;
  perform 1 from public.tournament_state where singleton for update;
  perform pg_advisory_xact_lock(hashtextextended(normalized, 0));
  if normalized is null or length(normalized) > 254
     or normalized !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or coalesce(cardinality(p_tournament_ids), 0) < 1
     or cardinality(p_tournament_ids) > 100
     or cardinality(p_tournament_ids) <> (select count(distinct x) from unnest(p_tournament_ids) x) then
    raise exception 'Choose a valid email and one or more tournaments.' using errcode = '22023';
  end if;
  if exists (
    select 1 from unnest(p_tournament_ids) id
    where not exists (select 1 from public.tournaments t where t.id = id)
  ) then
    raise exception 'Choose existing tournaments only.' using errcode = '22023';
  end if;
  if exists (
    select 1 from auth.users u join app_private.user_roles r on r.user_id = u.id
    where lower(u.email) = normalized and r.role = 'scorer'
  ) then
    raise exception 'An active scorer already uses this email.' using errcode = '23505';
  end if;
  insert into app_private.scorer_invitations(email, invited_by, tournament_ids, expires_at)
    values (normalized, caller, p_tournament_ids, now() + interval '7 days')
    on conflict (email) do update set invited_by = excluded.invited_by,
      tournament_ids = excluded.tournament_ids, expires_at = excluded.expires_at;
  return jsonb_build_object('invited', true);
end;
$$;

create or replace function public.claim_scorer_invitation()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare caller uuid; caller_email text; invitation app_private.scorer_invitations%rowtype;
begin
  select user_id, email into caller, caller_email from app_private.require_google_user();
  insert into public.tournament_state(singleton) values (true) on conflict do nothing;
  perform 1 from public.tournament_state where singleton for update;
  perform pg_advisory_xact_lock(hashtextextended(caller_email, 0));
  select * into invitation from app_private.scorer_invitations
    where email = caller_email for update;
  if not found or invitation.expires_at <= now() then
    return jsonb_build_object('claimed', false);
  end if;
  if exists (select 1 from app_private.user_roles where user_id = caller and role = 'scorer') then
    raise exception 'An active scorer already has access.' using errcode = '23505';
  end if;
  if exists (
    select 1 from app_private.user_roles where user_id = caller and role in ('owner', 'organizer')
  ) then
    raise exception 'This account already has organizer access.' using errcode = '23505';
  end if;
  insert into app_private.user_roles(user_id, role) values (caller, 'scorer')
    on conflict (user_id) do update set role = 'scorer';
  insert into app_private.scorer_assignments(user_id, tournament_id, assigned_by)
    select caller, id, invitation.invited_by from unnest(invitation.tournament_ids) id
    on conflict (user_id, tournament_id) do nothing;
  delete from app_private.scorer_invitations where email = caller_email;
  return jsonb_build_object('claimed', true);
end;
$$;

create or replace function public.request_scorer_access()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare caller uuid; caller_email text;
begin
  select user_id, email into caller, caller_email from app_private.require_google_user();
  if exists (select 1 from app_private.user_roles where user_id = caller) then
    raise exception 'This account already has access.' using errcode = '23505';
  end if;
  insert into app_private.scorer_requests(user_id, email, status)
    values (caller, caller_email, 'pending')
    on conflict (user_id) do update set email = excluded.email, status = 'pending',
      requested_at = now(), reviewed_by = null, reviewed_at = null;
  return jsonb_build_object('requested', true);
end;
$$;

create or replace function public.list_scorer_access()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare result jsonb;
begin
  perform app_private.require_manager();
  select jsonb_build_object(
    'scorers', coalesce((
      select jsonb_agg(jsonb_build_object('uid', u.id, 'email', u.email,
        'tournamentIds', coalesce(a.ids, '[]'::jsonb)))
      from app_private.user_roles r join auth.users u on u.id = r.user_id
      left join lateral (
        select jsonb_agg(tournament_id) ids from app_private.scorer_assignments where user_id = r.user_id
      ) a on true where r.role = 'scorer'
    ), '[]'::jsonb),
    'invitations', coalesce((
      select jsonb_agg(jsonb_build_object('email', email, 'tournamentIds', to_jsonb(tournament_ids),
        'expiresAt', expires_at)) from app_private.scorer_invitations where expires_at > now()
    ), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object('uid', q.user_id, 'email', q.email))
      from app_private.scorer_requests q where q.status = 'pending'
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

create or replace function public.review_scorer_request(p_action text, p_user_id uuid, p_tournament_ids text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare caller uuid; request_email text;
begin
  caller := app_private.require_manager();
  insert into public.tournament_state(singleton) values (true) on conflict do nothing;
  perform 1 from public.tournament_state where singleton for update;
  select email into request_email from app_private.scorer_requests
    where user_id = p_user_id and status = 'pending' for update;
  if not found then raise exception 'Access request was not found.' using errcode = 'P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended(request_email, 0));
  if p_action is null then
    raise exception 'Invalid scorer request action.' using errcode = '22023';
  elsif p_action = 'approve' then
    if coalesce(cardinality(p_tournament_ids), 0) < 1 then
      raise exception 'Choose at least one tournament.' using errcode = '22023';
    end if;
    if exists (select 1 from unnest(p_tournament_ids) id
      where not exists (select 1 from public.tournaments t where t.id = id)) then
      raise exception 'Choose existing tournaments only.' using errcode = '22023';
    end if;
    insert into app_private.user_roles(user_id, role) values (p_user_id, 'scorer')
      on conflict (user_id) do update set role = 'scorer'
      where app_private.user_roles.role = 'scorer';
    if not exists (select 1 from app_private.user_roles where user_id = p_user_id and role = 'scorer') then
      raise exception 'This account already has organizer access.' using errcode = '23505';
    end if;
    delete from app_private.scorer_assignments where user_id = p_user_id;
    insert into app_private.scorer_assignments(user_id, tournament_id, assigned_by)
      select p_user_id, id, caller from unnest(p_tournament_ids) id;
  elsif p_action <> 'reject' then
    raise exception 'Invalid scorer request action.' using errcode = '22023';
  end if;
  update app_private.scorer_requests set status = p_action, reviewed_by = caller, reviewed_at = now()
    where user_id = p_user_id;
  return jsonb_build_object('reviewed', true);
end;
$$;

create or replace function public.revoke_scorer(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare caller uuid; scorer_email text;
begin
  caller := app_private.require_manager();
  select lower(email) into scorer_email from auth.users where id = p_user_id;
  if scorer_email is not null then
    perform pg_advisory_xact_lock(hashtextextended(scorer_email, 0));
  end if;
  if exists (select 1 from app_private.user_roles where user_id = p_user_id and role = 'scorer') then
    insert into public.scorer_access_events(user_id, event) values (p_user_id, 'revoked');
  end if;
  delete from app_private.scorer_assignments where user_id = p_user_id;
  delete from app_private.user_roles where user_id = p_user_id and role = 'scorer';
  delete from app_private.scorer_invitations where email = scorer_email;
  update app_private.scorer_requests set status = 'rejected', reviewed_by = caller, reviewed_at = now()
    where user_id = p_user_id and status = 'pending';
  return jsonb_build_object('revoked', true);
end;
$$;

create or replace function public.load_tournament_store()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare state public.tournament_state%rowtype;
begin
  perform app_private.require_manager();
  select * into state from public.tournament_state where singleton;
  if not found then return jsonb_build_object('revision', 0, 'store', '{"tournaments":{}}'::jsonb); end if;
  return jsonb_build_object('revision', state.revision, 'store', app_private.build_tournament_store());
end;
$$;

create or replace function public.save_tournament_store(p_expected_revision bigint, p_store jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare caller uuid; state public.tournament_state%rowtype;
begin
  caller := app_private.require_manager();
  if p_expected_revision is null or p_expected_revision < 0
     or jsonb_typeof(p_store) is distinct from 'object'
     or jsonb_typeof(p_store->'tournaments') is distinct from 'object' then
    raise exception 'Invalid tournament data.' using errcode = '22023';
  end if;
  insert into public.tournament_state(singleton) values (true) on conflict do nothing;
  select * into state from public.tournament_state where singleton for update;
  if state.revision <> p_expected_revision then
    raise exception 'Cloud data changed on another device.' using errcode = '40001';
  end if;
  update public.tournament_state set revision = revision + 1, updated_at = now()
    where singleton;
  perform app_private.sync_tournament_entities(p_store);
  delete from app_private.scorer_assignments a
    where not (p_store->'tournaments' ? a.tournament_id);
  delete from app_private.scorer_invitations i
    where not exists (
      select 1 from unnest(i.tournament_ids) id
      where p_store->'tournaments' ? id
    );
  update app_private.scorer_invitations i
    set tournament_ids = array(
      select id from unnest(i.tournament_ids) id
      where p_store->'tournaments' ? id
    )
    where i.tournament_ids is distinct from array(
      select id from unnest(i.tournament_ids) id
      where p_store->'tournaments' ? id
    );
  perform app_private.refresh_published_tournaments(p_store);
  insert into public.tournament_events(revision, tournament_id)
    values (state.revision + 1, null);
  insert into public.tournament_events(revision, tournament_id)
    select state.revision + 1, tournament_id
    from (
      select key as tournament_id from jsonb_each(p_store->'tournaments')
      union
      select tournament_id from app_private.scorer_assignments
    ) changed;
  return jsonb_build_object('revision', state.revision + 1);
end;
$$;
