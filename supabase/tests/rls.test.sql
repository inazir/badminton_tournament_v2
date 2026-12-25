begin;

create extension if not exists pgtap with schema extensions;
select plan(132);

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

create temp table fixed_league_fixture(category jsonb, store jsonb);
insert into fixed_league_fixture values (
  '{"id":"cat","name":"Fixed","type":"singles","format":"single-league-fixed-matches",
    "participants":{"a":{"id":"a","name":"A"},"b":{"id":"b","name":"B"},"c":{"id":"c","name":"C"},"d":{"id":"d","name":"D"}},
    "teams":{},"groups":{},"groupConfig":{"groupCount":0,"allocationMethod":"manual","approved":false},
    "fixedLeague":{"matchesPerEntrant":2,"entrantIds":["a","b","c","d"],
      "targetDegrees":{"a":2,"b":2,"c":2,"d":2},"adjustment":null,"generation":{"seed":1,"fixtureCount":4,"rounds":2,"repeatCount":0,
      "byeCounts":{"a":0,"b":0,"c":0,"d":0},"completedEntrantByes":0,
      "repeatLowerBound":0,"roundLowerBound":2,"minimumRematchesProven":true,
      "minimumRoundsProven":true,"searchNodesUsed":1,"searchBudget":200000,
      "budgetExhausted":false},
      "cancelledResolutionConfirmed":false},
    "fixtures":{"type":"single-league-fixed-matches","rounds":2,"byes":[]},
    "scoring":{"gamePointsToWin":21,"gamesPerMatch":1,"winningMargin":0,"maxPoints":null,
      "winPoints":2,"drawPoints":1,"lossPoints":0,"policyVersion":2,
      "tieBreakers":["matchPoints","pointDifference","headToHead","pointsScored","matchWins"]},
    "qualification":{"qualifyingPositions":2},"playoffFormat":"none","playoffs":{},
    "champion":null,"tieResolutions":{},
    "matches":{
      "m1":{"id":"m1","groupId":"league","leg":1,"round":1,"t1":"a","t2":"b","games":[{"s1":"21","s2":"10"}],"status":"completed","resultType":"win","officialScore":true,"time":"","court":""},
      "m2":{"id":"m2","groupId":"league","leg":1,"round":1,"t1":"c","t2":"d","games":[],"status":"completed","resultType":"draw","officialScore":false,"time":"","court":""},
      "m3":{"id":"m3","groupId":"league","leg":1,"round":2,"t1":"a","t2":"c","games":[{"s1":"20","s2":"0"}],"status":"suspended","resultType":"no-result","officialScore":false,"time":"","court":""},
      "m4":{"id":"m4","groupId":"league","leg":1,"round":2,"t1":"b","t2":"d","games":[{"s1":"21","s2":"0"}],"status":"cancelled","resultType":"no-result","officialScore":false,"time":"","court":""}}}'::jsonb,
  null
);
update fixed_league_fixture set store = jsonb_build_object('tournaments',
  jsonb_build_object('t1', jsonb_build_object('id','t1','name','T','status','published',
    'startDate','','endDate','','description','','courts','{}'::jsonb,
    'categories',jsonb_build_object('cat',category))));
select lives_ok(
  $$select app_private.validate_fixed_match_store(store) from fixed_league_fixture$$,
  'fixed-match store passes server validation');
select throws_ok(
  $$select app_private.validate_fixed_match_store(
      jsonb_set(store,'{tournaments,t1,categories,cat,fixedLeague,matchesPerEntrant}','3'::jsonb))
    from fixed_league_fixture$$,
  '22023', null, 'fixed-match validation rejects unfair target degrees');
select is((select app_private.group_standings(category,null)->0->>'id' from fixed_league_fixture),
  'a', 'fixed-match standings rank the winner first');
select is((select (app_private.group_standings(category,null)->1->>'matchPoints')::integer
  from fixed_league_fixture), 1, 'administrative draw awards one point');
select is((select (entry->>'played')::integer
  from fixed_league_fixture,
    jsonb_array_elements(app_private.group_standings(category,null)) entry
  where entry->>'id'='d'), 1, 'cancelled match is not counted as played');
select is((select app_private.safe_public_projection(store->'tournaments'->'t1')
    #>>'{categories,0,format}' from fixed_league_fixture),
  'single-league-fixed-matches', 'public projection exposes fixed format');
select is((select app_private.safe_public_projection(store->'tournaments'->'t1')
    #>>'{categories,0,standings,0,name}' from fixed_league_fixture),
  'A', 'public projection includes overall fixed standings');
select ok((select exists (
    select 1 from fixed_league_fixture,
      jsonb_array_elements(app_private.safe_public_projection(store->'tournaments'->'t1')
        #>'{categories,0,matches}') match
    where match->>'status'='suspended' and match->'games'='[]'::jsonb)),
  'public projection suppresses suspended partial scores');
select ok(not (select app_private.safe_public_projection(store->'tournaments'->'t1')
    #>'{categories,0}' ? 'fixedLeague' from fixed_league_fixture),
  'public projection does not expose private fixed-league settings');
select is((select app_private.league_champion_id(category) from fixed_league_fixture),
  null, 'suspended fixed match blocks league champion');
select is((select app_private.league_champion_id(
    jsonb_set(jsonb_set(category,'{matches,m3,status}','"completed"'::jsonb),
      '{fixedLeague,cancelledResolutionConfirmed}','true'::jsonb)
    || jsonb_build_object('matches',
      (category->'matches') || jsonb_build_object('m3',
        (category->'matches'->'m3') || '{"status":"completed","resultType":"win","officialScore":true,"games":[{"s1":"21","s2":"5"}]}'::jsonb)))
  from fixed_league_fixture), 'a',
  'completed fixed league with confirmed cancellation returns champion');
select throws_ok(
  $$select app_private.validate_fixed_match_store(
      jsonb_set(store,'{tournaments,t1,categories,cat,matches,m1,status}','"paused"'::jsonb))
    from fixed_league_fixture$$,
  '22023', null, 'fixed-match validation rejects invalid match status');
select throws_ok(
  $$select app_private.validate_fixed_match_store(
      jsonb_set(store,'{tournaments,t1,categories,cat,scoring,policyVersion}','3'::jsonb))
    from fixed_league_fixture$$,
  '22023', null, 'fixed-match validation rejects unsupported scoring policy version');
select throws_ok(
  $$select app_private.validate_fixed_match_store(
      jsonb_set(store,'{tournaments,t1,categories,cat,matches,m1,officialScore}','"yes"'::jsonb))
    from fixed_league_fixture$$,
  '22023', null, 'fixed-match validation rejects non-boolean officialScore');
select throws_ok(
  $$select app_private.validate_fixed_match_store(
      jsonb_set(store,'{tournaments,t1,categories,cat,matches,m2,games}',
        '[{"s1":"21","s2":"21"}]'::jsonb))
    from fixed_league_fixture$$,
  '22023', null, 'fixed-match validation rejects unmarked retained score on administrative draw');
select throws_ok(
  $$select app_private.validate_fixed_match_store(
      jsonb_set(store,'{tournaments,t1,categories,cat,fixedLeague,generation}',
        '{"seed":1}'::jsonb))
    from fixed_league_fixture$$,
  '22023', null, 'fixed-match validation rejects incomplete generation metadata');
select throws_ok(
  $$select app_private.validate_fixed_match_store(
      jsonb_set(store,'{tournaments,t1,categories,cat,fixtures,byes}',
        '[{"round":1,"entrantId":"a"}]'::jsonb))
    from fixed_league_fixture$$,
  '22023', null, 'fixed-match validation rejects invalid fixture bye metadata');
select throws_ok(
  $$select app_private.validate_fixed_match_store(
      jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(store,
        '{tournaments,t1,categories,cat,participants,e}',
          '{"id":"e","name":"E"}'::jsonb),
        '{tournaments,t1,categories,cat,fixedLeague,matchesPerEntrant}','3'::jsonb),
        '{tournaments,t1,categories,cat,fixedLeague,entrantIds}',
          '["a","b","c","d","e"]'::jsonb),
        '{tournaments,t1,categories,cat,fixedLeague,targetDegrees}',
          '{"a":3,"b":3,"c":3,"d":3,"e":3}'::jsonb),
        '{tournaments,t1,categories,cat,fixedLeague,adjustment}',
          '{"mode":"one-fewer","entrantId":"e","confirmed":true}'::jsonb),
        '{tournaments,t1,categories,cat,matches}','{}'::jsonb))
    from fixed_league_fixture$$,
  '22023', null, 'fixed-match validation rejects adjustment that does not match target degrees');

-- Archive Tournament: archiving preserves the previous status, removes the
-- public projection, hides the tournament from the scorer workspace and
-- rejects scorer submissions; restoring republishes it. State here:
-- public-open is published (revision 5) and user ...004 is its scorer.
select has_column('public', 'tournaments', 'pre_archive_status',
  'tournaments store the pre-archive status');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$select public.save_tournament_store(5,
    '{"tournaments":{"public-open":{"id":"public-open","name":"Recreated Open",
      "status":"archived","preArchiveStatus":"published","categories":{}}}}'::jsonb)$$,
  'manager can archive a published tournament');
reset role;
select is((select pre_archive_status from public.tournaments where id = 'public-open'),
  'published', 'archiving stores the previous status');
select is((select count(*) from public.published_tournaments
  where tournament_id = 'public-open'), 0::bigint,
  'archived tournament has no public projection');
select is(app_private.build_tournament_store()
    #>> '{tournaments,public-open,preArchiveStatus}',
  'published', 'preArchiveStatus round-trips through the tournament store');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
select is(public.get_assigned_tournaments()->'tournaments', '{}'::jsonb,
  'scorer workspace skips archived tournaments');
select throws_ok(
  $$select public.submit_match_score(6, 'public-open', 'category-a', 'match-a',
    'group', '[{"s1":"21","s2":"10"}]'::jsonb)$$,
  '23514', null, 'scorer cannot submit a score to an archived tournament');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$select public.save_tournament_store(6,
    '{"tournaments":{"public-open":{"id":"public-open","name":"Recreated Open",
      "status":"published","categories":{}}}}'::jsonb)$$,
  'manager can restore an archived tournament');
reset role;
select ok((select pre_archive_status is null from public.tournaments
    where id = 'public-open')
  and (select count(*) from public.published_tournaments
    where tournament_id = 'public-open') = 1,
  'restoring clears the pre-archive status and republishes the tournament');

-- Permanent match numbering: server allocation ignores client numbers for an
-- existing tournament, preserves numbers by match ID, never reuses deleted
-- numbers, and exposes M codes to scorer/public projections. Revision is 7.
-- M1 was already allocated to match-a by the revision-2 save above and the
-- counter survives the tournament's deletion/recreation, so allocation here
-- starts at M2.
select has_column('public', 'matches', 'match_number',
  'matches store a permanent match number');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$select public.save_tournament_store(7,
    '{"tournaments":{"public-open":{"id":"public-open","name":"Recreated Open","status":"published","nextMatchNumber":1,
      "categories":{
        "men":{"id":"men","name":"Men","type":"singles","scoring":{"gamePointsToWin":21,"gamesPerMatch":1,"winningMargin":1,"maxPoints":21,"winPoints":2,"drawPoints":1,"lossPoints":0,"policyVersion":2,"tieBreakers":["matchPoints","pointDifference","headToHead","pointsScored","matchWins"]},"participants":{"a":{"id":"a","name":"A"},"b":{"id":"b","name":"B"}},"teams":{},"groups":{},"fixtures":{},"matches":{
          "m1":{"id":"m1","groupId":"g1","leg":1,"round":1,"t1":"a","t2":"b","games":[],"match_number":99},
          "m2":{"id":"m2","groupId":"g1","leg":1,"round":1,"t1":"b","t2":"a","games":[]}},"playoffs":{}},
        "kids":{"id":"kids","name":"Kids","type":"singles","scoring":{"gamePointsToWin":21,"gamesPerMatch":1,"winningMargin":1,"maxPoints":21,"winPoints":2,"drawPoints":1,"lossPoints":0,"policyVersion":2,"tieBreakers":["matchPoints","pointDifference","headToHead","pointsScored","matchWins"]},"participants":{"k1":{"id":"k1","name":"K1"},"k2":{"id":"k2","name":"K2"}},"teams":{},"groups":{},"fixtures":{},"matches":{
          "km1":{"id":"km1","groupId":"g2","leg":1,"round":1,"t1":"k1","t2":"k2","games":[],"match_number":1}},"playoffs":{}}
      }}}}'::jsonb)$$,
  'manager save allocates match numbers server-side');
reset role;
select is((select match_number from public.matches where tournament_id='public-open' and id='km1'),
  2, 'first allocated match continues after the earlier M1');
select is((select match_number from public.matches where tournament_id='public-open' and id='m1'),
  3, 'client-supplied number 99 is ignored for existing tournament');
select is((select match_number from public.matches where tournament_id='public-open' and id='m2'),
  4, 'unnumbered match receives next sequential number');
select is((select next_number from app_private.tournament_match_counters
  where tournament_id='public-open'), 5, 'counter advances past allocated numbers');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$select public.save_tournament_store(8,
    '{"tournaments":{"public-open":{"id":"public-open","name":"Recreated Open","status":"published","nextMatchNumber":1,
      "categories":{
        "men":{"id":"men","name":"Men","type":"singles","scoring":{"gamePointsToWin":21,"gamesPerMatch":1,"winningMargin":1,"maxPoints":21,"winPoints":2,"drawPoints":1,"lossPoints":0,"policyVersion":2,"tieBreakers":["matchPoints","pointDifference","headToHead","pointsScored","matchWins"]},"participants":{"a":{"id":"a","name":"A"},"b":{"id":"b","name":"B"}},"teams":{},"groups":{},"fixtures":{},"matches":{
          "m1":{"id":"m1","groupId":"g1","leg":1,"round":1,"t1":"a","t2":"b","games":[],"match_number":50},
          "m2":{"id":"m2","groupId":"g1","leg":1,"round":1,"t1":"b","t2":"a","games":[],"match_number":3},
          "m3":{"id":"m3","groupId":"g1","leg":1,"round":2,"t1":"a","t2":"b","games":[],"match_number":1}},"playoffs":{}}
      }}}}'::jsonb)$$,
  'stale client save cannot renumber or rewind the counter');
reset role;
select is((select match_number from public.matches where tournament_id='public-open' and id='m1'),
  3, 'existing match keeps its number despite client renumber attempt');
select is((select match_number from public.matches where tournament_id='public-open' and id='m3'),
  5, 'deleted M2 is never reused');
select ok((select data::text from public.published_tournaments
  where tournament_id='public-open') like '%"match_code": "M3"%'
  or (select data::text from public.published_tournaments
  where tournament_id='public-open') like '%"match_code":"M3"%',
  'public projection exposes match codes');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
select ok(public.get_assigned_tournaments()::text like '%M3%',
  'scorer workspace exposes match codes');
select throws_ok(
  $$select public.save_tournament_store(9, '{"tournaments":{}}'::jsonb)$$,
  '42501', null, 'scorer cannot allocate or renumber matches');
reset role;



-- Configurable policy-v2 tie-breakers: permutations, block-splitting
-- ranking agreement with the app, signatures, validation and the
-- tournament-default cloud round-trip. Revision is 9 here.
select has_column('public', 'tournaments', 'tie_breakers',
  'tournaments store the optional tie-breaker default');
select ok(app_private.valid_tie_breaker_order(
  '["matchPoints","matchWins","headToHead","pointsScored","pointDifference"]'::jsonb),
  'a permutation after match points is a valid order');
select ok(not app_private.valid_tie_breaker_order(
  '["pointDifference","matchPoints","headToHead","pointsScored","matchWins"]'::jsonb),
  'match points must stay first');
create temp table tie_breaker_bug(category jsonb);
insert into tie_breaker_bug values ('{"id": "bug", "name": "Bug", "type": "singles", "format": "group-round-robin", "participants": {"a": {"id": "a", "name": "A"}, "b": {"id": "b", "name": "B"}, "c": {"id": "c", "name": "C"}}, "teams": {}, "groups": {"g": {"id": "g", "name": "G", "entrantIds": ["a", "b", "c"]}}, "groupConfig": {"groupCount": 1, "allocationMethod": "manual", "roundRobinType": "single", "approved": true}, "fixtures": {}, "fixedLeague": null, "scoring": {"gamePointsToWin": 21, "gamesPerMatch": 1, "winningMargin": 2, "maxPoints": 30, "winPoints": 2, "drawPoints": 1, "lossPoints": 0, "policyVersion": 2, "tieBreakers": ["matchPoints", "pointDifference", "headToHead", "pointsScored", "matchWins"]}, "qualification": {"qualifyingPositions": 2}, "playoffFormat": "none", "playoffs": {}, "champion": null, "tieResolutions": {}, "matches": {"ab": {"id": "ab", "groupId": "g", "leg": 1, "round": 1, "t1": "a", "t2": "b", "games": [{"s1": "21", "s2": "19"}], "time": "", "court": ""}, "bc": {"id": "bc", "groupId": "g", "leg": 1, "round": 1, "t1": "b", "t2": "c", "games": [{"s1": "21", "s2": "19"}], "time": "", "court": ""}, "ca": {"id": "ca", "groupId": "g", "leg": 1, "round": 1, "t1": "c", "t2": "a", "games": [{"s1": "25", "s2": "23"}], "time": "", "court": ""}}}'::jsonb);
select is((select string_agg(entry->>'id', '' order by ordinal)
  from tie_breaker_bug,
    jsonb_array_elements(app_private.group_standings(category, category->'groups'->'g'))
      with ordinality standings(entry, ordinal)),
  'acb', 'bug fixture ranks A, C, B under the default order');
select ok((select (standings->0->'rankKey' = standings->1->'rankKey')
    and (standings->0->'rankKey' <> standings->2->'rankKey')
  from (select app_private.group_standings(category, category->'groups'->'g') as standings
        from tie_breaker_bug) ranked),
  'bug fixture leaves A and C in one manual tie block');
select is((select string_agg(entry->>'id', '' order by ordinal)
  from tie_breaker_bug,
    jsonb_array_elements(app_private.group_standings(
      jsonb_set(category, '{scoring,tieBreakers}',
        '["matchPoints","pointsScored","headToHead","pointDifference","matchWins"]'::jsonb),
      category->'groups'->'g')) with ordinality standings(entry, ordinal)),
  'cab', 'head-to-head decides a two-entrant block at its own step');
create temp table tie_breaker_rich(category jsonb);
insert into tie_breaker_rich values ('{"id": "rich", "name": "Rich", "type": "singles", "format": "group-round-robin", "participants": {"a": {"id": "a", "name": "A"}, "b": {"id": "b", "name": "B"}, "c": {"id": "c", "name": "C"}, "d": {"id": "d", "name": "D"}, "e": {"id": "e", "name": "E"}, "f": {"id": "f", "name": "F"}, "g": {"id": "g", "name": "G"}, "h": {"id": "h", "name": "H"}, "i": {"id": "i", "name": "I"}, "j": {"id": "j", "name": "J"}, "k": {"id": "k", "name": "K"}, "l": {"id": "l", "name": "L"}, "m": {"id": "m", "name": "M"}, "n": {"id": "n", "name": "N"}, "o": {"id": "o", "name": "O"}, "p": {"id": "p", "name": "P"}, "q": {"id": "q", "name": "Q"}}, "teams": {}, "groups": {"g": {"id": "g", "name": "G", "entrantIds": ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p", "q"]}}, "groupConfig": {"groupCount": 1, "allocationMethod": "manual", "roundRobinType": "single", "approved": true}, "fixtures": {}, "fixedLeague": null, "scoring": {"gamePointsToWin": 21, "gamesPerMatch": 1, "winningMargin": 2, "maxPoints": 30, "winPoints": 2, "drawPoints": 1, "lossPoints": 0, "policyVersion": 2, "tieBreakers": ["matchPoints", "pointDifference", "headToHead", "pointsScored", "matchWins"], "tieBreakerSource": "category"}, "qualification": {"qualifyingPositions": 2}, "playoffFormat": "none", "playoffs": {}, "champion": null, "tieResolutions": {}, "matches": {"m0": {"id": "m0", "groupId": "g", "leg": 1, "round": 1, "t1": "a", "t2": "b", "games": [{"s1": "21", "s2": "19"}], "time": "", "court": ""}, "m1": {"id": "m1", "groupId": "g", "leg": 1, "round": 1, "t1": "b", "t2": "c", "games": [{"s1": "21", "s2": "19"}], "time": "", "court": ""}, "m2": {"id": "m2", "groupId": "g", "leg": 1, "round": 1, "t1": "c", "t2": "a", "games": [{"s1": "25", "s2": "23"}], "time": "", "court": ""}, "m3": {"id": "m3", "groupId": "g", "leg": 1, "round": 1, "t1": "d", "t2": "e", "games": [{"s1": "21", "s2": "10"}], "time": "", "court": ""}, "m4": {"id": "m4", "groupId": "g", "leg": 1, "round": 1, "t1": "e", "t2": "f", "games": [{"s1": "21", "s2": "19"}], "time": "", "court": ""}, "m5": {"id": "m5", "groupId": "g", "leg": 1, "round": 1, "t1": "f", "t2": "d", "games": [{"s1": "21", "s2": "19"}], "time": "", "court": ""}, "m6": {"id": "m6", "groupId": "g", "leg": 1, "round": 1, "t1": "g", "t2": "h", "games": [{"s1": "21", "s2": "5"}], "time": "", "court": ""}, "m7": {"id": "m7", "groupId": "g", "leg": 1, "round": 1, "t1": "h", "t2": "g", "games": [{"s1": "21", "s2": "19"}], "time": "", "court": ""}, "m8": {"id": "m8", "groupId": "g", "leg": 1, "round": 1, "t1": "i", "t2": "j", "games": [{"s1": "21", "s2": "19"}], "time": "", "court": ""}, "m9": {"id": "m9", "groupId": "g", "leg": 1, "round": 1, "t1": "j", "t2": "k", "games": [{"s1": "21", "s2": "19"}], "time": "", "court": ""}, "m10": {"id": "m10", "groupId": "g", "leg": 1, "round": 1, "t1": "l", "t2": "m", "games": [{"s1": "21", "s2": "10"}], "time": "", "court": ""}, "m11": {"id": "m11", "groupId": "g", "leg": 1, "round": 1, "t1": "m", "t2": "n", "games": [{"s1": "21", "s2": "19"}], "time": "", "court": ""}, "m12": {"id": "m12", "groupId": "g", "leg": 1, "round": 1, "t1": "n", "t2": "o", "games": [{"s1": "21", "s2": "5"}], "time": "", "court": ""}, "m13": {"id": "m13", "groupId": "g", "leg": 1, "round": 1, "t1": "o", "t2": "p", "games": [{"s1": "21", "s2": "19"}], "time": "", "court": ""}, "d0": {"id": "d0", "groupId": "g", "leg": 1, "round": 1, "t1": "i", "t2": "k", "games": [], "status": "completed", "resultType": "draw", "officialScore": false, "time": "", "court": ""}, "d1": {"id": "d1", "groupId": "g", "leg": 1, "round": 1, "t1": "l", "t2": "p", "games": [], "status": "completed", "resultType": "draw", "officialScore": false, "time": "", "court": ""}, "d2": {"id": "d2", "groupId": "g", "leg": 1, "round": 1, "t1": "l", "t2": "q", "games": [], "status": "completed", "resultType": "draw", "officialScore": false, "time": "", "court": ""}, "d3": {"id": "d3", "groupId": "g", "leg": 1, "round": 1, "t1": "m", "t2": "p", "games": [], "status": "completed", "resultType": "draw", "officialScore": false, "time": "", "court": ""}, "d4": {"id": "d4", "groupId": "g", "leg": 1, "round": 1, "t1": "m", "t2": "q", "games": [], "status": "completed", "resultType": "draw", "officialScore": false, "time": "", "court": ""}, "d5": {"id": "d5", "groupId": "g", "leg": 1, "round": 1, "t1": "n", "t2": "p", "games": [], "status": "completed", "resultType": "draw", "officialScore": false, "time": "", "court": ""}, "d6": {"id": "d6", "groupId": "g", "leg": 1, "round": 1, "t1": "n", "t2": "q", "games": [], "status": "completed", "resultType": "draw", "officialScore": false, "time": "", "court": ""}, "d7": {"id": "d7", "groupId": "g", "leg": 1, "round": 1, "t1": "o", "t2": "q", "games": [], "status": "completed", "resultType": "draw", "officialScore": false, "time": "", "court": ""}}}'::jsonb);
create temp table tie_breaker_expected(tie_order jsonb, ids text);
insert into tie_breaker_expected values
  ('["matchPoints", "pointDifference", "headToHead", "pointsScored", "matchWins"]'::jsonb, 'nlqmipogdacbfjehk'),
  ('["matchPoints", "pointDifference", "headToHead", "matchWins", "pointsScored"]'::jsonb, 'nlqmipogdacbfjehk'),
  ('["matchPoints", "pointDifference", "pointsScored", "headToHead", "matchWins"]'::jsonb, 'nlqmipogdcabfjehk'),
  ('["matchPoints", "pointDifference", "pointsScored", "matchWins", "headToHead"]'::jsonb, 'nlqmipogdcabfjehk'),
  ('["matchPoints", "pointDifference", "matchWins", "headToHead", "pointsScored"]'::jsonb, 'nlqmipogdacbfjehk'),
  ('["matchPoints", "pointDifference", "matchWins", "pointsScored", "headToHead"]'::jsonb, 'nlqmipogdcabfjehk'),
  ('["matchPoints", "headToHead", "pointDifference", "pointsScored", "matchWins"]'::jsonb, 'nlqmipogdacbfjehk'),
  ('["matchPoints", "headToHead", "pointDifference", "matchWins", "pointsScored"]'::jsonb, 'nlqmipogdacbfjehk'),
  ('["matchPoints", "headToHead", "pointsScored", "pointDifference", "matchWins"]'::jsonb, 'nmlqoipacgdbfjehk'),
  ('["matchPoints", "headToHead", "pointsScored", "matchWins", "pointDifference"]'::jsonb, 'nmlqoipacgdbfjehk'),
  ('["matchPoints", "headToHead", "matchWins", "pointDifference", "pointsScored"]'::jsonb, 'nlmqiopgdacbfjehk'),
  ('["matchPoints", "headToHead", "matchWins", "pointsScored", "pointDifference"]'::jsonb, 'nmlqoipacgdbfjehk'),
  ('["matchPoints", "pointsScored", "pointDifference", "headToHead", "matchWins"]'::jsonb, 'nmlqoipcagdbfjehk'),
  ('["matchPoints", "pointsScored", "pointDifference", "matchWins", "headToHead"]'::jsonb, 'nmlqoipcagdbfjehk'),
  ('["matchPoints", "pointsScored", "headToHead", "pointDifference", "matchWins"]'::jsonb, 'nmlqoipcagdbfjehk'),
  ('["matchPoints", "pointsScored", "headToHead", "matchWins", "pointDifference"]'::jsonb, 'nmlqoipcagdbfjehk'),
  ('["matchPoints", "pointsScored", "matchWins", "pointDifference", "headToHead"]'::jsonb, 'nmlqoipcagdbfjehk'),
  ('["matchPoints", "pointsScored", "matchWins", "headToHead", "pointDifference"]'::jsonb, 'nmlqoipcagdbfjehk'),
  ('["matchPoints", "matchWins", "pointDifference", "headToHead", "pointsScored"]'::jsonb, 'nlmqiopgdacbfjehk'),
  ('["matchPoints", "matchWins", "pointDifference", "pointsScored", "headToHead"]'::jsonb, 'nlmqiopgdcabfjehk'),
  ('["matchPoints", "matchWins", "headToHead", "pointDifference", "pointsScored"]'::jsonb, 'nlmqiopgdacbfjehk'),
  ('["matchPoints", "matchWins", "headToHead", "pointsScored", "pointDifference"]'::jsonb, 'nmlqoipacgdbfjehk'),
  ('["matchPoints", "matchWins", "pointsScored", "pointDifference", "headToHead"]'::jsonb, 'nmlqoipcagdbfjehk'),
  ('["matchPoints", "matchWins", "pointsScored", "headToHead", "pointDifference"]'::jsonb, 'nmlqoipcagdbfjehk');
select is((select count(*) from tie_breaker_expected expected, tie_breaker_rich
  where (select string_agg(entry->>'id', '' order by ordinal)
    from jsonb_array_elements(app_private.group_standings(
      jsonb_set(category, '{scoring,tieBreakers}', expected.tie_order),
      category->'groups'->'g')) with ordinality standings(entry, ordinal))
    is distinct from expected.ids),
  0::bigint, 'SQL standings agree with the app for all 24 permutations');
select ok(not (select app_private.tie_resolution_signature(category, category->'groups'->'g')
    ? 'tieBreakers' from tie_breaker_bug),
  'default order stays out of the tie signature');
select is((select app_private.tie_resolution_signature(
      jsonb_set(category, '{scoring,tieBreakers}',
        '["matchPoints","headToHead","pointDifference","pointsScored","matchWins"]'::jsonb),
      category->'groups'->'g')->'tieBreakers' from tie_breaker_bug),
  '["matchPoints","headToHead","pointDifference","pointsScored","matchWins"]'::jsonb,
  'non-default order enters the tie signature');
select lives_ok(
  $$select app_private.validate_fixed_match_store(jsonb_build_object('tournaments',
    jsonb_build_object('t1', jsonb_build_object('id','t1','name','T','status','draft',
      'tieBreakers','["matchPoints","matchWins","pointsScored","headToHead","pointDifference"]'::jsonb,
      'categories', jsonb_build_object('bug',
        jsonb_set(jsonb_set(category, '{scoring,tieBreakers}',
          '["matchPoints","matchWins","pointsScored","headToHead","pointDifference"]'::jsonb),
          '{scoring,tieBreakerSource}', '"tournament"'::jsonb))))))
    from tie_breaker_bug$$,
  'permutation default with a following category validates');
select throws_ok(
  $$select app_private.validate_fixed_match_store(jsonb_build_object('tournaments',
    jsonb_build_object('t1', jsonb_build_object('id','t1','name','T','status','draft',
      'tieBreakers','["matchPoints","matchWins","pointsScored","headToHead","pointDifference"]'::jsonb,
      'categories', jsonb_build_object('bug', category)))))
    from tie_breaker_bug$$,
  '22023', null, 'following category must carry the tournament default as effective order');
select throws_ok(
  $$select app_private.validate_fixed_match_store(
      '{"tournaments":{"t1":{"id":"t1","name":"T","status":"draft",
        "tieBreakers":["pointDifference","matchPoints","headToHead","pointsScored","matchWins"],
        "categories":{}}}}'::jsonb)$$,
  '22023', null, 'invalid tournament tie-breaker order is rejected');
select throws_ok(
  $$select app_private.validate_fixed_match_store(jsonb_build_object('tournaments',
    jsonb_build_object('t1', jsonb_build_object('id','t1','name','T','status','draft',
      'categories', jsonb_build_object('bug',
        jsonb_set(category, '{scoring,tieBreakerSource}', '"league"'::jsonb))))))
    from tie_breaker_bug$$,
  '22023', null, 'invalid tie-breaker source is rejected');
grant select on tie_breaker_bug to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$select public.save_tournament_store(9, jsonb_build_object('tournaments',
    jsonb_build_object(
      'public-open', jsonb_build_object('id','public-open','name','Recreated Open',
        'status','published','startDate','','endDate','','description','','courts','{}'::jsonb,
        'tieBreakers','["matchPoints","pointDifference","headToHead","pointsScored","matchWins"]'::jsonb,
        'categories', jsonb_build_object('bug', category)),
      'plain-open', jsonb_build_object('id','plain-open','name','Plain Open',
        'status','draft','startDate','','endDate','','description','','courts','{}'::jsonb,
        'categories','{}'::jsonb))))
    from tie_breaker_bug$$,
  'manager can save a tournament tie-breaker default');
reset role;
select is(app_private.build_tournament_store()->'tournaments'->'public-open'->'tieBreakers',
  '["matchPoints","pointDifference","headToHead","pointsScored","matchWins"]'::jsonb,
  'tournament tie-breaker default round-trips through sync and build');
select ok(not (app_private.build_tournament_store()->'tournaments'->'plain-open'
    ? 'tieBreakers'),
  'absent tournament tie-breaker default stays absent after round-trip');
select ok(not (app_private.build_tournament_store()
    #> '{tournaments,public-open,categories,bug,scoring}' ? 'tieBreakerSource'),
  'missing tie-breaker source stays missing after round-trip');
select is((select string_agg(standing->>'name', '' order by ordinal)
  from public.published_tournaments,
    jsonb_array_elements(data#>'{categories,0,groups,0,standings}')
      with ordinality standings(standing, ordinal)
  where tournament_id = 'public-open'),
  'ACB', 'public standings use the corrected tie-block ranking');
select ok(not ((select data from public.published_tournaments
    where tournament_id = 'public-open')::text like '%tieBreaker%'),
  'public projection does not expose tie-breaker settings');


-- Auto-schedule settings: scheduling column round-trip, absent stays
-- absent, and per-match scheduleLocked rides the matches.data blob.
-- Revision is 10 here.
select has_column('public', 'tournaments', 'scheduling',
  'tournaments store optional auto-schedule settings');
select col_type_is('public', 'tournaments', 'scheduling', 'jsonb',
  'scheduling settings are jsonb');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$select public.save_tournament_store(10, jsonb_build_object('tournaments',
    jsonb_build_object(
      'public-open', jsonb_build_object('id','public-open','name','Recreated Open',
        'status','published','startDate','','endDate','','description','','courts','{}'::jsonb,
        'scheduling','{"matchDurationMinutes":12,"minRestMinutes":12,"startTime":"09:00","hallEndTime":"19:30","knockoutGapMinutes":24,"warningsEnabled":true,"playoffPlan":{"bug":{"format":"single-elimination","qualifiers":4}},"reservations":{}}'::jsonb,
        'categories', jsonb_build_object('bug',
          jsonb_set(category, '{matches,ab,scheduleLocked}', 'true'::jsonb))),
      'plain-open', jsonb_build_object('id','plain-open','name','Plain Open',
        'status','draft','startDate','','endDate','','description','','courts','{}'::jsonb,
        'categories','{}'::jsonb))))
    from tie_breaker_bug$$,
  'manager can save auto-schedule settings and a locked match');
reset role;
select is(app_private.build_tournament_store()->'tournaments'->'public-open'->'scheduling',
  '{"matchDurationMinutes":12,"minRestMinutes":12,"startTime":"09:00","hallEndTime":"19:30","knockoutGapMinutes":24,"warningsEnabled":true,"playoffPlan":{"bug":{"format":"single-elimination","qualifiers":4}},"reservations":{}}'::jsonb,
  'auto-schedule settings round-trip through sync and build');
select ok(not (app_private.build_tournament_store()->'tournaments'->'plain-open'
    ? 'scheduling'),
  'absent auto-schedule settings stay absent after round-trip');
select is(app_private.build_tournament_store()
    #> '{tournaments,public-open,categories,bug,matches,ab,scheduleLocked}',
  'true'::jsonb,
  'match scheduleLocked round-trips inside the match data blob');

set local role anon;
select is((select count(*) from public.published_tournaments), 1::bigint,
  'anonymous users see only published projections');
select ok(not ((select data from public.published_tournaments where tournament_id = 'public-open') ? 'scorers'),
  'public projection contains no scorer management data');

-- Player names in public projection: names only, no email/referee data.
reset role;
select is(app_private.entrant_player_names(
  '{"type":"doubles","participants":{"p1":{"name":"Player A","email":"a@example.com"},"p2":{"name":"Player B"}},"teams":{"t1":{"name":"Team 01","playerIds":["p1","p2"]}}}'::jsonb,'t1'),
  '["Player A","Player B"]'::jsonb, 'entrant player names resolve team members');
select ok((app_private.safe_public_projection(jsonb_build_object('id','pn','name','PN','status','published',
  'referees','{"r1":{"name":"Secret Referee"}}'::jsonb,
  'categories', jsonb_build_object('men', jsonb_build_object('name','Men','type','doubles',
    'participants','{"p1":{"name":"Player A","email":"a@example.com"},"p2":{"name":"Player B"},"p3":{"name":"Player C"},"p4":{"name":"Player D"}}'::jsonb,
    'teams','{"t1":{"name":"Team 01","playerIds":["p1","p2"]},"t2":{"name":"Team 02","playerIds":["p3","p4"]}}'::jsonb,
    'groups','{}'::jsonb,
    'matches','{"m1":{"t1":"t1","t2":"t2","status":"scheduled","games":[],"referees":{"main":"r1"}}}'::jsonb,
    'playoffs','{"matches":{}}'::jsonb))))::text like '%Player A%'),
  'public projection includes real player names');
select ok(not ((app_private.safe_public_projection(jsonb_build_object('id','pn','name','PN','status','published',
  'referees','{"r1":{"name":"Secret Referee"}}'::jsonb,
  'categories', jsonb_build_object('men', jsonb_build_object('name','Men','type','doubles',
    'participants','{"p1":{"name":"Player A","email":"a@example.com"},"p2":{"name":"Player B"}}'::jsonb,
    'teams','{"t1":{"name":"Team 01","playerIds":["p1","p2"]}}'::jsonb,
    'groups','{}'::jsonb,
    'matches','{"m1":{"t1":"t1","t2":"t1","status":"scheduled","games":[],"referees":{"main":"r1"}}}'::jsonb,
    'playoffs','{"matches":{}}'::jsonb))))::text like '%example.com%')),
  'public projection exposes no participant email');
select ok(not ((app_private.safe_public_projection(jsonb_build_object('id','pn','name','PN','status','published',
  'referees','{"r1":{"name":"Secret Referee"}}'::jsonb,
  'categories', jsonb_build_object('men', jsonb_build_object('name','Men','type','doubles',
    'participants','{"p1":{"name":"Player A"},"p2":{"name":"Player B"}}'::jsonb,
    'teams','{"t1":{"name":"Team 01","playerIds":["p1","p2"]}}'::jsonb,
    'groups','{}'::jsonb,
    'matches','{"m1":{"t1":"t1","t2":"t1","status":"scheduled","games":[],"referees":{"main":"r1"}}}'::jsonb,
    'playoffs','{"matches":{}}'::jsonb))))::text like '%Secret Referee%')),
  'public projection exposes no referee names');

select * from finish();

rollback;
