-- Auto-schedule settings persistence.
--
-- tournament.scheduling is an optional record (match duration/rest,
-- start and hall-end times, knockout gap/duration, warnings toggle,
-- per-category playoff plan and court reservations). Absent means the
-- app defaults apply and stays absent through saves, like tieBreakers.
-- Per-match fields such as scheduleLocked and the assigned time/court
-- already round-trip inside the matches.data jsonb blob (sync stores
-- the whole match minus games/matchNumber), so matches need no change.
--
-- sync_tournament_entities / build_tournament_store are copied from
-- 20261224000000_tie_breakers.sql with only the scheduling column
-- added to the insert and the rebuilt tournament record. The public
-- projection is a whitelist and does not expose scheduling.

alter table public.tournaments
  add column if not exists scheduling jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'tournaments_scheduling_valid'
      and conrelid = 'public.tournaments'::regclass
  ) then
    alter table public.tournaments
      add constraint tournaments_scheduling_valid
      check (scheduling is null or jsonb_typeof(scheduling) = 'object');
  end if;
end;
$$;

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
    insert into public.tournaments(id, name, status, pre_archive_status, start_date, end_date, description, courts, referees, next_match_number, tie_breakers, scheduling)
    values (tournament_key, tournament->>'name', tournament->>'status',
      case when tournament->>'preArchiveStatus' in ('draft', 'published', 'completed')
        then tournament->>'preArchiveStatus' end,
      coalesce(tournament->>'startDate', ''), coalesce(tournament->>'endDate', ''),
      coalesce(tournament->>'description', ''), coalesce(tournament->'courts', '{}'::jsonb), coalesce(tournament->'referees', '{}'::jsonb),
      coalesce((select next_number from app_private.tournament_match_counters c where c.tournament_id=tournament_key),
        case when tournament->>'nextMatchNumber' ~ '^[0-9]+$' then greatest((tournament->>'nextMatchNumber')::int,1) else 1 end),
      case when tournament->'tieBreakers' is not null
             and tournament->'tieBreakers' <> 'null'::jsonb
           then tournament->'tieBreakers' end,
      case when jsonb_typeof(tournament->'scheduling') = 'object'
           then tournament->'scheduling' end);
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
        insert into public.matches(tournament_id, category_id, stage, id, data, match_number)
          values (tournament_key, category_key, match_stage, entity_key,
            (entity - 'games' - 'matchNumber')
              || case when coalesce(entity->>'match_number', entity->>'matchNumber') ~ '^[0-9]+$'
                   then jsonb_build_object('match_number', (coalesce(entity->>'match_number', entity->>'matchNumber'))::int)
                   else '{}'::jsonb end,
            case when coalesce(entity->>'match_number', entity->>'matchNumber') ~ '^[0-9]+$'
              then (coalesce(entity->>'match_number', entity->>'matchNumber'))::int end);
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
      select coalesce(jsonb_object_agg(m.id, m.data || case when m.match_number is not null then jsonb_build_object('match_number', m.match_number) else '{}'::jsonb end || jsonb_build_object('games', coalesce(g.games, '[]'::jsonb))), '{}'::jsonb)
        into group_matches from public.matches m
        left join lateral (
          select jsonb_agg(data order by game_number) games from public.match_games
          where tournament_id = m.tournament_id and category_id = m.category_id
            and stage = m.stage and match_id = m.id
        ) g on true
        where m.tournament_id = category_row.tournament_id and m.category_id = category_row.id
          and m.stage = 'group';
      select coalesce(jsonb_object_agg(m.id, m.data || case when m.match_number is not null then jsonb_build_object('match_number', m.match_number) else '{}'::jsonb end || jsonb_build_object('games', coalesce(g.games, '[]'::jsonb))), '{}'::jsonb)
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
      'nextMatchNumber', coalesce((select next_number from app_private.tournament_match_counters c where c.tournament_id=tournament_row.id), tournament_row.next_match_number, 1),
      'categories', categories_data
    );
    if tournament_row.pre_archive_status is not null then
      tournament_data := tournament_data
        || jsonb_build_object('preArchiveStatus', tournament_row.pre_archive_status);
    end if;
    -- Optional tournament tie-breaker default: absent stays absent.
    if tournament_row.tie_breakers is not null then
      tournament_data := tournament_data
        || jsonb_build_object('tieBreakers', tournament_row.tie_breakers);
    end if;
    -- Optional auto-schedule settings: absent stays absent.
    if tournament_row.scheduling is not null then
      tournament_data := tournament_data
        || jsonb_build_object('scheduling', tournament_row.scheduling);
    end if;
    result := jsonb_set(result, array['tournaments', tournament_row.id], tournament_data, true);
  end loop;
  return result;
end;
$$;


-- Refresh public projections from the rebuilt store, as in the
-- tie-breakers migration, so projections never lag a schema change.
do $$
begin
  perform app_private.refresh_published_tournaments(app_private.build_tournament_store());
end;
$$;

revoke all on function app_private.sync_tournament_entities(jsonb)
  from public, anon, authenticated, service_role;
revoke all on function app_private.build_tournament_store()
  from public, anon, authenticated, service_role;
