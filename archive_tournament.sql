-- Archive Tournament: preserve the status a tournament had before archiving
-- so Restore can return it to exactly that status. Archiving itself reuses
-- the existing tournaments.status = 'archived' value; no data is deleted.
-- Archived tournaments are excluded from the public projection (refresh
-- only publishes status='published'), from the scorer workspace, and from
-- scorer score submission.

alter table public.tournaments
  add column if not exists pre_archive_status text
  check (pre_archive_status is null
    or pre_archive_status in ('draft', 'published', 'completed'));

-- Latest definitions: sync/build from 20261217000001_referees.sql
-- (20261221000000_stage_scoring.sql did not replace them),
-- refresh_published_tournaments from 20260120000001_backend.sql,
-- get_assigned_tournaments/submit_match_score from
-- 20261221000000_stage_scoring.sql. Only the archive changes noted
-- in each function differ from those definitions.

create or replace function app_private.sync_tournament_entities(p_store jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tournament_key text;
  tournament jsonb;
  category_key text;
  category jsonb;
  entity_key text;
  entity jsonb;
  match_stage text;
  score_game jsonb;
  game_number integer;
begin
  delete from public.tournaments where id is not null;
  for tournament_key, tournament in select key, value from jsonb_each(p_store->'tournaments') loop
    insert into public.tournaments(id, name, status, pre_archive_status, start_date, end_date, description, courts, referees)
    values (tournament_key, tournament->>'name', tournament->>'status',
      case when tournament->>'preArchiveStatus' in ('draft', 'published', 'completed')
        then tournament->>'preArchiveStatus' end,
      coalesce(tournament->>'startDate', ''), coalesce(tournament->>'endDate', ''),
      coalesce(tournament->>'description', ''), coalesce(tournament->'courts', '{}'::jsonb), coalesce(tournament->'referees', '{}'::jsonb));
    for category_key, category in select key, value from jsonb_each(tournament->'categories') loop
      insert into public.categories(tournament_id, id, name, type, settings)
      values (tournament_key, category_key, category->>'name', category->>'type',
        (category - 'participants' - 'teams' - 'groups' - 'fixtures' - 'matches' - 'playoffs')
          || jsonb_build_object('playoffs', coalesce(category->'playoffs', '{}'::jsonb) - 'matches'));
      for entity_key, entity in select key, value from jsonb_each(coalesce(category->'participants', '{}'::jsonb)) loop
        insert into public.participants(tournament_id, category_id, id, name)
        values (tournament_key, category_key, entity_key, entity->>'name');
      end loop;
      for entity_key, entity in select key, value from jsonb_each(coalesce(category->'teams', '{}'::jsonb)) loop
        insert into public.teams(tournament_id, category_id, id, name, player_ids)
        values (tournament_key, category_key, entity_key, entity->>'name',
          coalesce(array(select jsonb_array_elements_text(entity->'playerIds')), '{}'::text[]));
      end loop;
      for entity_key, entity in select key, value from jsonb_each(coalesce(category->'groups', '{}'::jsonb)) loop
        insert into public.tournament_groups(tournament_id, category_id, id, name, entrant_ids)
        values (tournament_key, category_key, entity_key, entity->>'name',
          coalesce(array(select jsonb_array_elements_text(entity->'entrantIds')), '{}'::text[]));
      end loop;
      if jsonb_typeof(category->'fixtures') = 'object' and category->'fixtures' <> '{}'::jsonb then
        insert into public.fixtures(tournament_id, category_id, id, data)
        values (tournament_key, category_key, 'root', category->'fixtures');
      end if;
      for match_stage, entity_key, entity in
        select 'group', key, value from jsonb_each(coalesce(category->'matches', '{}'::jsonb))
        union all
        select 'playoff', key, value from jsonb_each(coalesce(category->'playoffs'->'matches', '{}'::jsonb))
      loop
        insert into public.matches(tournament_id, category_id, stage, id, data)
          values (tournament_key, category_key, match_stage, entity_key, entity - 'games');
        game_number := 0;
        for score_game in select value from jsonb_array_elements(coalesce(entity->'games', '[]'::jsonb)) loop
          game_number := game_number + 1;
          insert into public.match_games(tournament_id, category_id, stage, match_id, game_number, score_one, score_two, data)
          values (tournament_key, category_key, match_stage, entity_key, game_number,
            case when coalesce(score_game->>'s1', '') ~ '^[0-9]+$' then (score_game->>'s1')::numeric end,
            case when coalesce(score_game->>'s2', '') ~ '^[0-9]+$' then (score_game->>'s2')::numeric end,
            score_game);
        end loop;
      end loop;
    end loop;
  end loop;
end;
$$;

create or replace function app_private.build_tournament_store()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  tournament_row public.tournaments%rowtype;
  category_row public.categories%rowtype;
  result jsonb := '{"tournaments":{}}'::jsonb;
  tournament_data jsonb;
  category_data jsonb;
  categories_data jsonb;
  participants_data jsonb;
  teams_data jsonb;
  groups_data jsonb;
  fixtures_data jsonb;
  group_matches jsonb;
  playoff_matches jsonb;
begin
  for tournament_row in select * from public.tournaments order by id loop
    categories_data := '{}'::jsonb;
    for category_row in select * from public.categories
      where tournament_id = tournament_row.id order by id loop
      select coalesce(jsonb_object_agg(id, jsonb_build_object('id', id, 'name', name)), '{}'::jsonb)
        into participants_data from public.participants
        where tournament_id = category_row.tournament_id and category_id = category_row.id;
      select coalesce(jsonb_object_agg(id, jsonb_build_object('id', id, 'name', name,
        'playerIds', to_jsonb(player_ids))), '{}'::jsonb)
        into teams_data from public.teams
        where tournament_id = category_row.tournament_id and category_id = category_row.id;
      select coalesce(jsonb_object_agg(id, jsonb_build_object('id', id, 'name', name,
        'entrantIds', to_jsonb(entrant_ids))), '{}'::jsonb)
        into groups_data from public.tournament_groups
        where tournament_id = category_row.tournament_id and category_id = category_row.id;
      select coalesce(data, '{}'::jsonb) into fixtures_data from public.fixtures
        where tournament_id = category_row.tournament_id and category_id = category_row.id and id = 'root';
      fixtures_data := coalesce(fixtures_data, '{}'::jsonb);
      select coalesce(jsonb_object_agg(m.id, m.data || jsonb_build_object('games', coalesce(g.games, '[]'::jsonb))), '{}'::jsonb)
        into group_matches from public.matches m
        left join lateral (
          select jsonb_agg(data order by game_number) games from public.match_games
          where tournament_id = m.tournament_id and category_id = m.category_id
            and stage = m.stage and match_id = m.id
        ) g on true
        where m.tournament_id = category_row.tournament_id and m.category_id = category_row.id
          and m.stage = 'group';
      select coalesce(jsonb_object_agg(m.id, m.data || jsonb_build_object('games', coalesce(g.games, '[]'::jsonb))), '{}'::jsonb)
        into playoff_matches from public.matches m
        left join lateral (
          select jsonb_agg(data order by game_number) games from public.match_games
          where tournament_id = m.tournament_id and category_id = m.category_id
            and stage = m.stage and match_id = m.id
        ) g on true
        where m.tournament_id = category_row.tournament_id and m.category_id = category_row.id
          and m.stage = 'playoff';
      category_data := category_row.settings || jsonb_build_object(
        'id', category_row.id, 'name', category_row.name, 'type', category_row.type,
        'participants', participants_data, 'teams', teams_data, 'groups', groups_data,
        'fixtures', fixtures_data, 'matches', group_matches,
        'playoffs', coalesce(category_row.settings->'playoffs', '{}'::jsonb)
          || jsonb_build_object('matches', playoff_matches)
      );
      categories_data := categories_data || jsonb_build_object(category_row.id, category_data);
    end loop;
    tournament_data := jsonb_build_object(
      'id', tournament_row.id, 'name', tournament_row.name, 'status', tournament_row.status,
      'startDate', tournament_row.start_date, 'endDate', tournament_row.end_date,
      'description', tournament_row.description, 'courts', tournament_row.courts, 'referees', tournament_row.referees,
      'categories', categories_data
    );
    if tournament_row.pre_archive_status is not null then
      tournament_data := tournament_data
        || jsonb_build_object('preArchiveStatus', tournament_row.pre_archive_status);
    end if;
    result := jsonb_set(result, array['tournaments', tournament_row.id], tournament_data, true);
  end loop;
  return result;
end;
$$;

create or replace function app_private.refresh_published_tournaments(p_store jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare tournament jsonb; tournament_key text;
begin
  delete from public.published_tournaments where tournament_id is not null;
  for tournament_key, tournament in select key, value from jsonb_each(p_store->'tournaments') loop
    if tournament->>'status' = 'published' and tournament->>'status' <> 'archived' then
      insert into public.published_tournaments(tournament_id, data)
        values (tournament_key, app_private.safe_public_projection(tournament || jsonb_build_object('id', tournament_key)));
    end if;
  end loop;
end;
$$;

create or replace function public.get_assigned_tournaments()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid;
  state public.tournament_state%rowtype;
  tournament_id text;
  tournament jsonb;
  category_id text;
  category jsonb;
  match_id text;
  match jsonb;
  output_tournaments jsonb := '{}'::jsonb;
  store jsonb;
  output_categories jsonb;
  output_matches jsonb;
  entries jsonb;
  name_one text;
  name_two text;
  first_id text;
  second_id text;
  scoring jsonb;
  playoffs jsonb;
begin
  select user_id into caller from app_private.require_google_user();
  if not exists (select 1 from app_private.user_roles where user_id = caller and role = 'scorer') then
    raise exception 'Scorer access is required.' using errcode = '42501';
  end if;
  select * into state from public.tournament_state where singleton;
  if not found then return jsonb_build_object('revision', 0, 'tournaments', '{}'::jsonb); end if;
  store := app_private.build_tournament_store();
  for tournament_id in select a.tournament_id from app_private.scorer_assignments a where a.user_id = caller loop
    tournament := store->'tournaments'->tournament_id;
    if tournament is null or tournament->>'status' = 'archived' then continue; end if;
    output_categories := '[]'::jsonb;
    for category_id, category in select key, value from jsonb_each(coalesce(tournament->'categories', '{}'::jsonb)) loop
      entries := case when category->>'type' = 'singles' then category->'participants' else category->'teams' end;
      output_matches := '[]'::jsonb;
      for match_id, match in select key, value from jsonb_each(coalesce(category->'matches', '{}'::jsonb)) loop
        name_one := coalesce(entries->(match->>'t1')->>'name', '');
        name_two := coalesce(entries->(match->>'t2')->>'name', '');
        output_matches := output_matches || jsonb_build_array(jsonb_build_object(
          'id', match_id, 'stage', 'group',
          'group', case when category->>'format'='single-league-fixed-matches' then 'League'
            else coalesce(category->'groups'->(match->>'groupId')->>'name', '') end,
          'title', '', 'round', match->'round', 'leg', match->'leg',
          'first', name_one, 'second', name_two,
          'time', coalesce(match->>'time', ''), 'court', coalesce(match->>'court', ''),
          'games', coalesce(match->'games', '[]'::jsonb), 'scoring', app_private.stage_scoring(category->'scoring', match),
          'status', coalesce(match->>'status',
            app_private.match_outcome(match,category->'scoring')->>'status','scheduled'),
          'resultType', coalesce(match->>'resultType',
            app_private.match_outcome(match,category->'scoring')->>'resultType'),
          'officialScore', coalesce(match->'officialScore'='true'::jsonb,false),
          'complete', coalesce((app_private.match_outcome(match,category->'scoring')->>'complete')::boolean,false),
          'submittedByMe', match->>'scoreSubmittedBy' = caller::text,
          'submittedAt', case when match->>'scoreSubmittedBy' = caller::text then coalesce(match->>'scoreSubmittedAt', '') else '' end
        ));
      end loop;
      playoffs := coalesce(category->'playoffs', '{}'::jsonb);
      scoring := case when playoffs->'scoring' is null or playoffs->'scoring' = 'null'::jsonb
        then category->'scoring' else playoffs->'scoring' end;
      for match_id, match in select key, value from jsonb_each(coalesce(playoffs->'matches', '{}'::jsonb)) loop
        first_id := app_private.resolve_playoff_participant(playoffs, match->'t1', category->'scoring');
        second_id := app_private.resolve_playoff_participant(playoffs, match->'t2', category->'scoring');
        name_one := coalesce(entries->first_id->>'name', '');
        name_two := coalesce(entries->second_id->>'name', '');
        output_matches := output_matches || jsonb_build_array(jsonb_build_object(
          'id', match_id, 'stage', 'playoff', 'group', '',
          'title', coalesce(match->>'title', ''), 'round', match->'round', 'leg', match->'leg',
          'first', name_one, 'second', name_two,
          'time', coalesce(match->>'time', ''), 'court', coalesce(match->>'court', ''),
          'games', coalesce(match->'games', '[]'::jsonb), 'scoring', app_private.stage_scoring(scoring, match),
          'complete', app_private.score_is_complete(match->'games', app_private.stage_scoring(scoring, match)),
          'submittedByMe', match->>'scoreSubmittedBy' = caller::text,
          'submittedAt', case when match->>'scoreSubmittedBy' = caller::text then coalesce(match->>'scoreSubmittedAt', '') else '' end
        ));
      end loop;
      output_categories := output_categories || jsonb_build_array(jsonb_build_object(
        'id', category_id, 'name', category->>'name',
        'format', coalesce(category->>'format','group-round-robin'),
        'matches', output_matches
      ));
    end loop;
    output_tournaments := output_tournaments || jsonb_build_object(tournament_id,
      jsonb_build_object('id', tournament_id, 'name', tournament->>'name', 'categories', output_categories));
  end loop;
  return jsonb_build_object('revision', state.revision, 'tournaments', output_tournaments);
end;
$$;

create or replace function public.submit_match_score(
  p_expected_revision bigint,
  p_tournament_id text,
  p_category_id text,
  p_match_id text,
  p_stage text,
  p_games jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid;
  state public.tournament_state%rowtype;
  store jsonb;
  tournament jsonb;
  category jsonb;
  match_path text[];
  match jsonb;
  scoring jsonb;
  score jsonb;
  assignment_exists boolean;
  first_id text;
  second_id text;
  existing_complete boolean;
  group_data jsonb;
  entries jsonb;
begin
  select user_id into caller from app_private.require_google_user();
  if p_expected_revision is null or p_expected_revision < 0
     or p_tournament_id is null or p_category_id is null or p_match_id is null or p_stage is null
     or p_tournament_id !~ '^[A-Za-z0-9_-]{1,128}$'
     or p_category_id !~ '^[A-Za-z0-9_-]{1,128}$'
     or p_match_id !~ '^[A-Za-z0-9_-]{1,128}$'
     or p_stage not in ('group', 'playoff') then
    raise exception 'Invalid score submission.' using errcode = '22023';
  end if;
  select * into state from public.tournament_state where singleton for update;
  if not found then raise exception 'Tournament data is unavailable.' using errcode = 'P0002'; end if;
  select true into assignment_exists from app_private.scorer_assignments
    where user_id = caller and tournament_id = p_tournament_id for update;
  if not coalesce(assignment_exists, false)
     or not exists (select 1 from app_private.user_roles where user_id = caller and role = 'scorer') then
    raise exception 'Assigned scorer access is required.' using errcode = '42501';
  end if;
  store := app_private.build_tournament_store();
  tournament := store->'tournaments'->p_tournament_id;
  if tournament is not null and tournament->>'status' = 'archived' then
    raise exception 'Tournament is archived and cannot accept scores.' using errcode = '23514';
  end if;
  category := tournament->'categories'->p_category_id;
  if p_stage = 'group' then
    match_path := array['tournaments', p_tournament_id, 'categories', p_category_id, 'matches', p_match_id];
  else
    match_path := array['tournaments', p_tournament_id, 'categories', p_category_id, 'playoffs', 'matches', p_match_id];
  end if;
  match := store #> match_path;
  if category is null or match is null then raise exception 'Assigned match was not found.' using errcode = 'P0002'; end if;
  entries := case when category->>'type' = 'singles' then category->'participants' else category->'teams' end;
  scoring := app_private.stage_scoring(case when p_stage = 'playoff'
    and category->'playoffs'->'scoring' is not null
    and category->'playoffs'->'scoring' <> 'null'::jsonb
    then category->'playoffs'->'scoring' else category->'scoring' end, match);
  if p_stage = 'playoff' then
    first_id := app_private.resolve_playoff_participant(category->'playoffs', match->'t1', category->'scoring');
    second_id := app_private.resolve_playoff_participant(category->'playoffs', match->'t2', category->'scoring');
    if first_id is null or second_id is null or first_id = second_id
       or entries->first_id is null or entries->second_id is null then
      raise exception 'Playoff participants are not decided.' using errcode = '23514';
    end if;
  elsif category->>'format'='single-league-fixed-matches' then
    if match->>'groupId' <> 'league' or match->>'t1' is null or match->>'t2' is null
       or match->>'t1' = match->>'t2'
       or not coalesce(category->'fixedLeague'->'entrantIds' ? (match->>'t1'),false)
       or not coalesce(category->'fixedLeague'->'entrantIds' ? (match->>'t2'),false)
       or entries->(match->>'t1') is null or entries->(match->>'t2') is null then
      raise exception 'Match participants are invalid.' using errcode='23514';
    end if;
  else
    group_data := category->'groups'->(match->>'groupId');
    if group_data is null or match->>'t1' is null or match->>'t2' is null
       or match->>'t1' = match->>'t2'
       or not coalesce(group_data->'entrantIds' ? (match->>'t1'), false)
       or not coalesce(group_data->'entrantIds' ? (match->>'t2'), false)
       or entries->(match->>'t1') is null or entries->(match->>'t2') is null then
      raise exception 'Match participants are invalid.' using errcode = '23514';
    end if;
  end if;
  if coalesce(match->>'status','scheduled') in ('suspended','cancelled') then
    raise exception 'Match is not available for scorer submission.' using errcode='23514';
  end if;
  score := app_private.score_result(p_games, scoring);
  existing_complete := coalesce((app_private.match_outcome(match,scoring)->>'complete')::boolean,false)
    or match->>'status'='completed'
    or match->>'scoreSubmittedBy' is not null
    or (match->>'legacySingleGame' = 'true'
      and jsonb_array_length(coalesce(match->'games', '[]'::jsonb)) = 1
      and coalesce(match->'games'->0->>'s1', '') ~ '^[0-9]+$'
      and coalesce(match->'games'->0->>'s2', '') ~ '^[0-9]+$');
  if existing_complete then
    if match->>'scoreSubmittedBy' = caller::text and match->'games' = score->'games' then
      return jsonb_build_object('revision', state.revision, 'alreadyApplied', true);
    end if;
    raise exception 'Match is not available for scorer submission.' using errcode = '23514';
  end if;
  if state.revision <> p_expected_revision then
    raise exception 'Cloud data changed on another device.' using errcode = '40001';
  end if;
  match := match || jsonb_build_object('games', score->'games', 'legacySingleGame', false,
    'scoreSubmittedBy', caller::text, 'scoreSubmittedAt', now());
  if p_stage='group' and match->>'status' is not null then
    match := match || jsonb_build_object('status','completed','resultType','win',
      'officialScore',true);
    match := match - 'retainedPartialScore';
  end if;
  store := jsonb_set(store, match_path, match, false);
  update public.tournament_state set revision = revision + 1, updated_at = now()
    where singleton;
  perform app_private.sync_tournament_entities(store);
  perform app_private.refresh_published_tournaments(store);
  insert into public.tournament_events(revision, tournament_id)
    values (state.revision + 1, p_tournament_id);
  return jsonb_build_object('revision', state.revision + 1, 'alreadyApplied', false);
end;
$$;

revoke all on function app_private.sync_tournament_entities(jsonb)
  from public, anon, authenticated, service_role;
revoke all on function app_private.build_tournament_store()
  from public, anon, authenticated, service_role;
revoke all on function app_private.refresh_published_tournaments(jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.get_assigned_tournaments() from public, anon;
revoke all on function public.submit_match_score(bigint, text, text, text, text, jsonb)
  from public, anon;
grant execute on function public.get_assigned_tournaments() to authenticated;
grant execute on function public.submit_match_score(bigint, text, text, text, text, jsonb)
  to authenticated;
