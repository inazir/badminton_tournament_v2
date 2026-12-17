begin;

create extension if not exists pgtap with schema extensions;
select plan(63);

create function app_private.permission_default_probe()
returns boolean
language sql
set search_path = ''
as $$ select true $$;

select ok(not has_schema_privilege('anon', 'app_private', 'USAGE'),
  'anonymous role cannot use the private schema');
select ok(not has_schema_privilege('authenticated', 'app_private', 'USAGE'),
  'authenticated role cannot use the private schema');
select ok(not has_schema_privilege('service_role', 'app_private', 'USAGE'),
  'service role cannot use the private schema');
select ok(not exists (
  select 1 from pg_proc p
  where p.pronamespace = 'app_private'::regnamespace
    and has_function_privilege('anon', p.oid, 'EXECUTE')
), 'anonymous role cannot execute private functions');
select ok(not exists (
  select 1 from pg_proc p
  where p.pronamespace = 'app_private'::regnamespace
    and has_function_privilege('authenticated', p.oid, 'EXECUTE')
), 'authenticated role cannot execute private functions');
select ok(not exists (
  select 1 from pg_proc p
  where p.pronamespace = 'app_private'::regnamespace
    and has_function_privilege('service_role', p.oid, 'EXECUTE')
), 'service role cannot execute private functions');
select ok(not exists (
  select 1
  from pg_proc p
  cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  where p.pronamespace = 'app_private'::regnamespace
    and a.grantee = 0
    and a.privilege_type = 'EXECUTE'
), 'PUBLIC has no execute grant on private functions');
select ok(not has_function_privilege('anon', 'app_private.permission_default_probe()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'app_private.permission_default_probe()', 'EXECUTE')
  and not has_function_privilege('service_role', 'app_private.permission_default_probe()', 'EXECUTE'),
  'new private functions do not grant execute to client or service roles');
select ok(not exists (
  select 1
  from pg_proc p
  cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  where p.oid = 'app_private.permission_default_probe()'::regprocedure
    and a.grantee = 0
    and a.privilege_type = 'EXECUTE'
), 'new private functions do not grant execute to PUBLIC');
select ok((
  select count(*) = 14
    and bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE'))
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proname = any(array[
      'get_access', 'list_organizers', 'manage_organizer', 'claim_organizer_invitation',
      'invite_scorer', 'claim_scorer_invitation', 'request_scorer_access',
      'list_scorer_access', 'review_scorer_request', 'revoke_scorer',
      'get_assigned_tournaments', 'submit_match_score', 'load_tournament_store',
      'save_tournament_store'
    ])
), 'authenticated retains execute on all application RPCs');
drop function app_private.permission_default_probe();

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'owner@example.com', '', now(),
    '{"provider":"google","providers":["google"]}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'organizer@example.com', '', now(),
    '{"provider":"google","providers":["google"]}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'scorer@example.com', '', now(),
    '{"provider":"google","providers":["google"]}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'visitor@example.com', '', now(),
    '{"provider":"google","providers":["google"]}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000005', 'authenticated', 'authenticated', 'rejected@example.com', '', now(),
    '{"provider":"google","providers":["google"]}', '{}', now(), now());

insert into auth.identities (user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select id, id::text, jsonb_build_object('sub', id::text, 'email', email), 'google', now(), now(), now()
from auth.users where id::text like '00000000-0000-0000-0000-00000000000%';

insert into app_private.user_roles(user_id, role) values
  ('00000000-0000-0000-0000-000000000001', 'owner'),
  ('00000000-0000-0000-0000-000000000002', 'organizer'),
  ('00000000-0000-0000-0000-000000000003', 'scorer');
insert into app_private.scorer_assignments(user_id, tournament_id, assigned_by)
values ('00000000-0000-0000-0000-000000000003', 'public-open', '00000000-0000-0000-0000-000000000002');
insert into app_private.scorer_invitations(email, invited_by, tournament_ids, expires_at)
values ('scorer@example.com', '00000000-0000-0000-0000-000000000002',
  array['public-open'], now() + interval '1 day');
insert into public.tournament_state(singleton, revision) values (true, 1);
insert into public.tournaments(id, name, status) values
  ('public-open', 'Public Open', 'published'),
  ('private-open', 'Private Open', 'draft');
insert into public.categories(tournament_id, id, name, type, settings)
values ('public-open', 'category-a', 'Singles', 'singles',
  '{"groupConfig":{"groupCount":1,"allocationMethod":"manual","roundRobinType":"single","approved":true},"scoring":{"gamePointsToWin":21,"gamesPerMatch":3,"winningMargin":2,"maxPoints":30,"winPoints":2,"lossPoints":0,"drawPoints":0,"tieBreakers":["matchPoints","matchWins","gameDifference","pointDifference","pointsScored"]},"qualification":{"qualifyingPositions":2},"playoffFormat":"none","playoffs":{"matches":{}},"champion":null,"tieResolutions":{}}');
insert into public.participants(tournament_id, category_id, id, name) values
  ('public-open', 'category-a', 'player-a', 'Player A'),
  ('public-open', 'category-a', 'player-b', 'Player B');
insert into public.tournament_groups(tournament_id, category_id, id, name, entrant_ids)
values ('public-open', 'category-a', 'group-a', 'Group A', array['player-a', 'player-b']);
insert into public.matches(tournament_id, category_id, stage, id, data)
values ('public-open', 'category-a', 'group', 'match-a',
  '{"id":"match-a","groupId":"group-a","t1":"player-a","t2":"player-b","round":1,"leg":1,"games":[]}');
insert into public.published_tournaments(tournament_id, data)
values ('public-open', '{"id":"public-open","name":"Public Open","status":"published","categories":[]}');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is(public.get_access()->>'role', 'primary-owner', 'owner role comes from protected database table');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select is(public.get_access()->>'role', 'organizer', 'organizer role is verified from protected database table');
select throws_ok(
  $$select public.manage_organizer('add', 'new@example.com')$$,
  '42501', null, 'organizer cannot manage other organizers'
);

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select is(public.get_access()->>'role', 'scorer', 'scorer role is verified from protected database table');
select is((select count(*) from public.tournament_state), 0::bigint,
  'scorer cannot read organizer tournament snapshot');
select throws_ok(
  $$insert into app_private.user_roles(user_id, role) values (auth.uid(), 'owner')$$,
  '42501', null, 'scorer cannot write role assignments directly'
);
select throws_ok(
  $$insert into public.matches(tournament_id, category_id, stage, id, data)
    values ('public-open', 'category-a', 'group', 'forged', '{}')$$,
  '42501', null, 'scorer cannot write fixture data directly'
);
select throws_ok(
  $$select public.submit_match_score(1, 'private-open', 'c', 'm', 'group', '[{"s1":"21","s2":"5"}]'::jsonb)$$,
  '42501', null, 'scorer cannot submit a score outside assigned tournament'
);

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$select public.invite_scorer('scorer@example.com', array['public-open'])$$,
  '23505', null, 'active scorer cannot receive another invitation'
);
select lives_ok(
  $$select public.revoke_scorer('00000000-0000-0000-0000-000000000003')$$,
  'revocation deactivates scorer and removes pending invitation'
);

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select is((public.claim_scorer_invitation()->>'claimed')::boolean, false,
  'revoked scorer cannot claim old pending invitation');
select is(public.get_access()->>'role', 'visitor', 'revoked scorer remains inactive after old claim');
select is((select count(*) from public.scorer_access_events where user_id = auth.uid()), 1::bigint,
  'revoked scorer receives only own revocation event');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$select public.invite_scorer('scorer@example.com', array['public-open'])$$,
  'fresh invitation is allowed after revocation'
);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select is((public.claim_scorer_invitation()->>'claimed')::boolean, true,
  'scorer can claim a fresh invitation after revocation');
select is((public.claim_scorer_invitation()->>'claimed')::boolean, false,
  'duplicate invitation claim does not change access');
select throws_ok(
  $$select public.submit_match_score(1, 'public-open', 'category-a', 'match-a', 'group', '[{"s1":"20","s2":"20"}]'::jsonb)$$,
  '22023', null, 'server rejects incomplete or invalid score'
);
select is((public.submit_match_score(1, 'public-open', 'category-a', 'match-a', 'group',
  '[{"s1":"21","s2":"10"},{"s1":"21","s2":"15"}]'::jsonb)->>'revision')::integer,
  2, 'server accepts valid assigned score and commits revision');
select is((public.submit_match_score(1, 'public-open', 'category-a', 'match-a', 'group',
  '[{"s1":"21","s2":"10"},{"s1":"21","s2":"15"}]'::jsonb)->>'alreadyApplied')::boolean,
  true, 'duplicate score submission is idempotent');
reset role;
select is((select count(*) from public.match_games where tournament_id = 'public-open'), 2::bigint,
  'accepted score persists normalized game rows');
set local role authenticated;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$select public.save_tournament_store(1, '{"tournaments":{}}'::jsonb)$$,
  '40001', null, 'stale full-store write cannot overwrite newer score'
);
select lives_ok(
  $$select public.revoke_scorer('00000000-0000-0000-0000-000000000003')$$,
  'second revocation completes'
);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select throws_ok(
  $$select public.submit_match_score(2, 'public-open', 'category-a', 'match-a', 'group', '[{"s1":"21","s2":"10"}]'::jsonb)$$,
  '42501', null, 'revoked scorer cannot submit scores'
);

reset role;
insert into app_private.scorer_assignments(user_id, tournament_id, assigned_by)
values ('00000000-0000-0000-0000-000000000003', 'public-open', '00000000-0000-0000-0000-000000000002')
on conflict (user_id, tournament_id) do nothing;
insert into app_private.scorer_invitations(email, invited_by, tournament_ids, expires_at)
values ('visitor@example.com', '00000000-0000-0000-0000-000000000002',
  array['public-open'], now() + interval '1 day');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $$select public.save_tournament_store(2,
    '{"tournaments":{
      "public-open":{"id":"public-open","name":"Public Open","status":"published","categories":{
        "category-a":{"name":"Singles","type":"singles",
          "groupConfig":{"groupCount":1,"allocationMethod":"manual","roundRobinType":"single","approved":true},
          "participants":{"player-a":{"name":"Player A"},"player-b":{"name":"Player B"}},
          "groups":{"group-a":{"name":"Group A","entrantIds":["player-a","player-b"]}},
          "fixtures":{"roundRobinType":"single","groups":{"group-a":{"roundRobinType":"single"}}},
          "scoring":{"gamePointsToWin":21,"gamesPerMatch":3,"winningMargin":2,"maxPoints":30,
            "winPoints":2,"lossPoints":0,"drawPoints":0,
            "tieBreakers":["matchPoints","matchWins","gameDifference","pointDifference","pointsScored"]},
          "qualification":{"qualifyingPositions":2},"playoffFormat":"none",
          "playoffs":{"matches":{}},"champion":null,"tieResolutions":{},
          "matches":{"match-a":{"id":"match-a","groupId":"group-a","t1":"player-a","t2":"player-b",
            "round":1,"leg":1,"games":[{"s1":"21","s2":"10"},{"s1":"21","s2":"15"}]}}}}},
      "private-open":{"id":"private-open","name":"Private Open","status":"draft","categories":{}},
      "new-open":{"id":"new-open","name":"New Open","status":"draft","categories":{
        "category-new":{"name":"New Singles","type":"singles",
          "groupConfig":{"groupCount":1,"allocationMethod":"manual","roundRobinType":"single","approved":true},
          "participants":{"player-c":{"name":"Player C"},"player-d":{"name":"Player D"}},
          "groups":{"group-new":{"name":"New Group","entrantIds":["player-c","player-d"]}},
          "fixtures":{"roundRobinType":"single","groups":{"group-new":{"roundRobinType":"single"}}},
          "scoring":{"gamePointsToWin":21,"gamesPerMatch":1,"winningMargin":2,"maxPoints":30,
            "winPoints":2,"lossPoints":0,"drawPoints":0,
            "tieBreakers":["matchPoints","matchWins","gameDifference","pointDifference","pointsScored"]},
          "qualification":{"qualifyingPositions":2},"playoffFormat":"none",
          "playoffs":{"matches":{}},"champion":null,"tieResolutions":{},
          "matches":{"match-new":{"id":"match-new","groupId":"group-new","t1":"player-c","t2":"player-d",
            "round":1,"leg":1,"games":[{"s1":"21","s2":"8"}]}}}}
    }}}'::jsonb)$$,
  'normal full-store save retains scorer access tied to existing tournament'
);
reset role;
select is((select count(*) from public.tournaments
  where id in ('public-open', 'private-open', 'new-open')),
  3::bigint, 'saving a new tournament retains existing tournament rows');
select is((select count(*) from public.categories
  where tournament_id = 'public-open' and id = 'category-a'),
  1::bigint, 'saving a new tournament preserves existing category data');
select is((select count(*) from public.participants
  where tournament_id = 'public-open'),
  2::bigint, 'saving a new tournament preserves existing participants');
select is((select count(*) from public.match_games where tournament_id = 'public-open'),
  2::bigint, 'saving a new tournament preserves existing normalized scores');
select is((select count(*) from public.match_games where tournament_id = 'new-open'),
  1::bigint, 'saving a new tournament persists its normalized score');
select is((select count(*) from app_private.scorer_assignments
  where user_id = '00000000-0000-0000-0000-000000000003' and tournament_id = 'public-open'),
  1::bigint, 'normal full-store save preserves existing scorer assignment');
select is((select tournament_ids from app_private.scorer_invitations
  where email = 'visitor@example.com'), array['public-open']::text[],
  'normal full-store save preserves pending invitation');
set local role authenticated;
select lives_ok(
  $$select public.save_tournament_store(3, '{"tournaments":{}}'::jsonb)$$,
  'full-store save can remove tournaments'
);
reset role;
select is((select count(*) from app_private.scorer_assignments
  where tournament_id = 'public-open'), 0::bigint,
  'deleted tournament removes stale scorer assignments');
select is((select count(*) from app_private.scorer_invitations
  where email = 'visitor@example.com'), 0::bigint,
  'deleted tournament removes empty pending invitations');
set local role authenticated;
select lives_ok(
  $$select public.save_tournament_store(4,
    '{"tournaments":{"public-open":{"id":"public-open","name":"Recreated Open","status":"published","categories":{}}}}'::jsonb)$$,
  'deleted tournament ID can be recreated'
);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
select is((public.claim_scorer_invitation()->>'claimed')::boolean, false,
  'old invitation cannot grant access after its tournament is recreated');
select lives_ok(
  $$select public.request_scorer_access()$$,
  'visitor can request scorer access'
);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$select public.review_scorer_request(
    'approved', '00000000-0000-0000-0000-000000000004', array['public-open'])$$,
  '22023', null, 'scorer request review rejects status values as actions'
);
select lives_ok(
  $$select public.review_scorer_request(
    'approve', '00000000-0000-0000-0000-000000000004',
    array['public-open', 'public-open'])$$,
  'manager can approve a scorer request with duplicate tournament IDs'
);
reset role;
select is((select status from app_private.scorer_requests
  where user_id = '00000000-0000-0000-0000-000000000004'),
  'approved', 'approved scorer request stores the approved status');
select is((select count(*) from app_private.scorer_assignments
  where user_id = '00000000-0000-0000-0000-000000000004'
    and tournament_id = 'public-open'),
  1::bigint, 'approved scorer request creates one assignment per tournament');
select is((select role from app_private.user_roles
  where user_id = '00000000-0000-0000-0000-000000000004'),
  'scorer', 'approved scorer request grants the scorer role');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
select lives_ok(
  $$select public.request_scorer_access()$$,
  'second visitor can request scorer access'
);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$select public.review_scorer_request(
    'reject', '00000000-0000-0000-0000-000000000005', array[]::text[])$$,
  'manager can reject a scorer request'
);
reset role;
select is((select status from app_private.scorer_requests
  where user_id = '00000000-0000-0000-0000-000000000005'),
  'rejected', 'rejected scorer request stores the rejected status');
select is((select count(*) from app_private.user_roles
  where user_id = '00000000-0000-0000-0000-000000000005'),
  0::bigint, 'rejected scorer request grants no role');

select is(
  app_private.league_champion_id(
    '{"name":"Singles","type":"singles","participants":{
      "player-a":{"name":"Player A"},"player-b":{"name":"Player B"}},
      "groups":{"group-a":{"id":"group-a","name":"Group A","entrantIds":["player-a","player-b"]}},
      "fixtures":{"roundRobinType":"single","groups":{"group-a":{"roundRobinType":"single"}}},
      "scoring":{"gamePointsToWin":21,"gamesPerMatch":1,"winningMargin":2,"maxPoints":30,
        "winPoints":2,"lossPoints":0,"drawPoints":0,
        "tieBreakers":["matchPoints","matchWins","gameDifference","pointDifference","pointsScored"]},
      "matches":{"match-a":{"id":"match-a","groupId":"group-a","t1":"player-a","t2":"player-b",
        "round":1,"leg":1,"games":[{"s1":"21","s2":"5"}]}}}'::jsonb
  ),
  'player-a', 'completed two-player singles league returns first-place entrant id'
);
select is(
  app_private.safe_public_projection(
    '{"id":"league","name":"League","categories":{"category-a":{
      "name":"Singles","type":"singles","participants":{
        "player-a":{"name":"Player A"},"player-b":{"name":"Player B"}},
      "groups":{"group-a":{"id":"group-a","name":"Group A","entrantIds":["player-a","player-b"]}},
      "fixtures":{"roundRobinType":"single","groups":{"group-a":{"roundRobinType":"single"}}},
      "scoring":{"gamePointsToWin":21,"gamesPerMatch":1,"winningMargin":2,"maxPoints":30,
        "winPoints":2,"lossPoints":0,"drawPoints":0,
        "tieBreakers":["matchPoints","matchWins","gameDifference","pointDifference","pointsScored"]},
      "matches":{"match-a":{"id":"match-a","groupId":"group-a","t1":"player-a","t2":"player-b",
        "round":1,"leg":1,"games":[{"s1":"21","s2":"5"}]}},
      "playoffs":{"matches":{}}}}}'::jsonb
  )#>>'{categories,0,champion}',
  'Player A', 'public league projection includes computed champion'
);
select is(
  app_private.safe_public_projection(
    '{"id":"playoff","name":"Playoff","categories":{"category-a":{
      "name":"Singles","type":"singles","participants":{
        "player-a":{"name":"Player A"},"player-b":{"name":"Player B"}},
      "scoring":{"gamePointsToWin":21,"gamesPerMatch":1,"winningMargin":2,"maxPoints":30},
      "playoffs":{"matches":{"final":{"id":"final","title":"Final","round":1,"t1":"player-a",
        "t2":"player-b","games":[{"s1":"5","s2":"21"}]}}}}}}'::jsonb
  )#>>'{categories,0,champion}',
  'Player B', 'public playoff projection includes final winner'
);
select is((
  with base(category) as (
    select '{"name":"Singles","type":"singles","participants":{
        "player-a":{"name":"Player A"},"player-b":{"name":"Player B"}},
      "scoring":{"winPoints":2,"lossPoints":0,"drawPoints":0,
        "tieBreakers":["matchPoints","matchWins","gameDifference","pointDifference","pointsScored"]},
      "groups":{"group-a":{"id":"group-a","name":"Group A","entrantIds":["player-a","player-b"]}},
      "matches":{},"tieResolutions":{}}'::jsonb
  ), signed(category) as (
    select category || jsonb_build_object('tieResolutions',
      jsonb_build_object('group-a', jsonb_build_object('["player-a","player-b"]',
        jsonb_build_object('signature',
          app_private.tie_resolution_signature(category, category->'groups'->'group-a')::text,
          'order', jsonb_build_array('player-b','player-a')))))
    from base
  )
  select app_private.safe_public_projection(jsonb_build_object('id','ties','name','Ties',
    'categories',jsonb_build_object('category-a',category)))
    #>>'{categories,0,groups,0,standings,0,name}'
  from signed
), 'Player B', 'valid manual group tie resolution controls public standings order');
select ok(not ((
  with base(category) as (
    select '{"name":"Singles","type":"singles","participants":{
        "player-a":{"name":"Player A"},"player-b":{"name":"Player B"}},
      "scoring":{"winPoints":2,"lossPoints":0,"drawPoints":0,
        "tieBreakers":["matchPoints","matchWins","gameDifference","pointDifference","pointsScored"]},
      "groups":{"group-a":{"id":"group-a","name":"Group A","entrantIds":["player-a","player-b"]}},
      "matches":{},"tieResolutions":{}}'::jsonb
  ), signed(category) as (
    select category || jsonb_build_object('tieResolutions',
      jsonb_build_object('group-a', jsonb_build_object('["player-a","player-b"]',
        jsonb_build_object('signature',
          app_private.tie_resolution_signature(category, category->'groups'->'group-a')::text,
          'order', jsonb_build_array('player-b','player-a')))))
    from base
  )
  select app_private.safe_public_projection(jsonb_build_object('id','ties','name','Ties',
    'categories',jsonb_build_object('category-a',category)))
    #>'{categories,0,groups,0,standings,0}' ? 'id'
  from signed
)), 'public standings do not expose entrant IDs');
select is((
  with base(category) as (
    select '{"name":"Singles","type":"singles","participants":{
        "player-a":{"name":"Player A"},"player-b":{"name":"Player B"}},
      "scoring":{"winPoints":2,"lossPoints":0,"drawPoints":0,
        "tieBreakers":["matchPoints","matchWins","gameDifference","pointDifference","pointsScored"]},
      "groups":{"group-a":{"id":"group-a","name":"Group A","entrantIds":["player-a","player-b"]}},
      "matches":{},"tieResolutions":{}}'::jsonb
  ), stale_signature(signature) as (
    select app_private.tie_resolution_signature(category, category->'groups'->'group-a')::text from base
  ), current_category(category) as (
    select category || jsonb_build_object('matches',
      '{"match-a":{"id":"match-a","groupId":"group-a","t1":"player-a","t2":"player-b",
        "leg":1,"games":[]}}'::jsonb)
      || jsonb_build_object('tieResolutions',
        jsonb_build_object('group-a', jsonb_build_object('["player-a","player-b"]',
          jsonb_build_object('signature', stale_signature.signature,
            'order', jsonb_build_array('player-b','player-a')))))
    from base cross join stale_signature
  )
  select app_private.safe_public_projection(jsonb_build_object('id','ties','name','Ties',
    'categories',jsonb_build_object('category-a',category)))
    #>>'{categories,0,groups,0,standings,0,name}'
  from current_category
), 'Player A', 'stale tie resolution is ignored after match changes');

set local role anon;
select is((select count(*) from public.published_tournaments), 1::bigint,
  'anonymous users see only published projections');
select ok(not ((select data from public.published_tournaments where tournament_id = 'public-open') ? 'scorers'),
  'public projection contains no scorer management data');

select * from finish();
rollback;
