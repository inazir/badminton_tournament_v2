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
    insert into public.tournaments(id, name, status, start_date, end_date, description, courts)
    values (tournament_key, tournament->>'name', tournament->>'status',
      coalesce(tournament->>'startDate', ''), coalesce(tournament->>'endDate', ''),
      coalesce(tournament->>'description', ''), coalesce(tournament->'courts', '{}'::jsonb));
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
      'description', tournament_row.description, 'courts', tournament_row.courts,
      'categories', categories_data
    );
    result := jsonb_set(result, array['tournaments', tournament_row.id], tournament_data, true);
  end loop;
  return result;
end;
$$;

create or replace function app_private.score_result(p_games jsonb, p_scoring jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  target numeric;
  games_per_match integer;
  margin numeric;
  max_points numeric;
  games_won integer[] := array[0, 0];
  normalized jsonb := '[]'::jsonb;
  game jsonb;
  score_one numeric;
  score_two numeric;
  game_winner integer;
  winner integer := -1;
  idx integer := 0;
begin
  if coalesce(p_scoring->>'gamePointsToWin', '') !~ '^[0-9]+$'
     or coalesce(p_scoring->>'gamesPerMatch', '') !~ '^[0-9]+$'
     or coalesce(p_scoring->>'winningMargin', '') !~ '^[0-9]+$' then
    raise exception 'Invalid scoring configuration.' using errcode = '22023';
  end if;
  target := (p_scoring->>'gamePointsToWin')::numeric;
  games_per_match := (p_scoring->>'gamesPerMatch')::integer;
  margin := (p_scoring->>'winningMargin')::numeric;
  if jsonb_typeof(p_games) <> 'array' or jsonb_typeof(p_scoring) <> 'object'
     or target < 1 or games_per_match < 1 or games_per_match > 7 or games_per_match % 2 = 0
     or margin < 0 then
    raise exception 'Invalid scoring configuration or score.' using errcode = '22023';
  end if;
  if p_scoring->'maxPoints' <> 'null'::jsonb then
    max_points := (p_scoring->>'maxPoints')::numeric;
    if max_points < target then raise exception 'Invalid scoring cap.' using errcode = '22023'; end if;
  end if;
  if jsonb_array_length(p_games) = 0 or jsonb_array_length(p_games) > games_per_match then
    raise exception 'Enter a complete match score.' using errcode = '22023';
  end if;
  for game in select value from jsonb_array_elements(p_games) loop
    idx := idx + 1;
    if coalesce(game->>'s1', '') !~ '^[0-9]+$' or coalesce(game->>'s2', '') !~ '^[0-9]+$' then
      raise exception 'Scores must be non-negative whole numbers.' using errcode = '22023';
    end if;
    score_one := (game->>'s1')::numeric;
    score_two := (game->>'s2')::numeric;
    if max_points is not null and (score_one > max_points or score_two > max_points) then
      raise exception 'Score exceeds the configured cap.' using errcode = '22023';
    end if;
    if winner >= 0 then raise exception 'No games may follow a decided match.' using errcode = '22023'; end if;
    game_winner := -1;
    if abs(score_one - score_two) > 0 and greatest(score_one, score_two) >= target
       and abs(score_one - score_two) >= margin then
      game_winner := case when score_one > score_two then 0 else 1 end;
    elsif max_points is not null and greatest(score_one, score_two) = max_points then
      if score_one = score_two then raise exception 'A game cannot end tied at the cap.' using errcode = '22023'; end if;
      game_winner := case when score_one > score_two then 0 else 1 end;
    else
      raise exception 'Every submitted game must be complete.' using errcode = '22023';
    end if;
    games_won[game_winner + 1] := games_won[game_winner + 1] + 1;
    if games_won[game_winner + 1] >= floor(games_per_match / 2.0) + 1 then winner := game_winner; end if;
    normalized := normalized || jsonb_build_array(jsonb_build_object('s1', score_one::text, 's2', score_two::text));
  end loop;
  if winner < 0 then raise exception 'Enter enough games to decide the match.' using errcode = '22023'; end if;
  return jsonb_build_object('games', normalized, 'winnerIndex', winner);
end;
$$;

create or replace function app_private.score_is_complete(p_games jsonb, p_scoring jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  perform app_private.score_result(p_games, p_scoring);
  return true;
exception when others then
  return false;
end;
$$;

create or replace function app_private.resolve_playoff_participant(
  p_playoffs jsonb,
  p_token jsonb,
  p_scoring jsonb,
  p_depth integer default 0
)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  source_match jsonb;
  result jsonb;
  winner_index integer;
  side text;
begin
  if jsonb_typeof(p_token) = 'string' then return p_token #>> '{}'; end if;
  if jsonb_typeof(p_token) <> 'object' or p_depth > 8 then return null; end if;
  source_match := p_playoffs->'matches'->(p_token->>'sourceMatchId');
  if source_match is null then return null; end if;
  result := app_private.score_result(source_match->'games',
    case when p_playoffs->'scoring' is null or p_playoffs->'scoring' = 'null'::jsonb
      then p_scoring else p_playoffs->'scoring' end);
  winner_index := (result->>'winnerIndex')::integer;
  if p_token->>'outcome' = 'loser' then winner_index := 1 - winner_index;
  elsif p_token->>'outcome' <> 'winner' then return null;
  end if;
  side := case when winner_index = 0 then 't1' else 't2' end;
  return app_private.resolve_playoff_participant(
    p_playoffs, source_match->side, p_scoring, p_depth + 1
  );
exception when others then
  return null;
end;
$$;

create or replace function app_private.public_match_projection(
  p_category jsonb,
  p_match jsonb,
  p_stage text
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  entries jsonb;
  first_id text;
  second_id text;
begin
  entries := case when p_category->>'type' = 'singles'
    then p_category->'participants' else p_category->'teams' end;
  if p_stage = 'playoff' then
    first_id := app_private.resolve_playoff_participant(
      p_category->'playoffs', p_match->'t1', p_category->'scoring'
    );
    second_id := app_private.resolve_playoff_participant(
      p_category->'playoffs', p_match->'t2', p_category->'scoring'
    );
  else
    first_id := p_match->>'t1';
    second_id := p_match->>'t2';
  end if;
  return jsonb_build_object(
    'stage', p_stage,
    'group', case when p_stage = 'group'
      then coalesce(p_category->'groups'->(p_match->>'groupId')->>'name', '') else '' end,
    'title', coalesce(p_match->>'title', ''),
    'round', p_match->'round',
    'leg', p_match->'leg',
    'first', coalesce(entries->first_id->>'name', ''),
    'second', coalesce(entries->second_id->>'name', ''),
    'time', coalesce(p_match->>'time', ''),
    'court', coalesce(p_match->>'court', ''),
    'games', coalesce((
      select jsonb_agg(jsonb_build_object('first', g.value->'s1', 'second', g.value->'s2'))
      from jsonb_array_elements(coalesce(p_match->'games', '[]'::jsonb)) g
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function app_private.tie_resolution_signature(p_category jsonb, p_group jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  with entrants as (
    select value as id from jsonb_array_elements_text(coalesce(p_group->'entrantIds', '[]'::jsonb))
      where p_group is not null
    union all
    select key from jsonb_each(case when p_category->>'type' = 'singles'
      then p_category->'participants' else p_category->'teams' end)
      where p_group is null
  )
  select jsonb_build_object(
    'scope', coalesce(p_group->>'id', 'league'),
    'entrantIds', coalesce((select jsonb_agg(id order by id collate "C") from entrants), '[]'::jsonb),
    'scoring', p_category->'scoring',
    'matches', coalesce((
      select jsonb_agg(jsonb_build_array(
        m.key, m.value->'groupId', m.value->'leg', m.value->'t1', m.value->'t2',
        m.value->'games', coalesce(m.value->'legacySingleGame' = 'true'::jsonb, false)
      ) order by m.key collate "C")
      from jsonb_each(coalesce(p_category->'matches', '{}'::jsonb)) m
      where p_group is null or m.value->>'groupId' = p_group->>'id'
    ), '[]'::jsonb)
  );
$$;

create or replace function app_private.manual_tie_order(
  p_category jsonb,
  p_group jsonb,
  p_entrant_ids jsonb
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  scope text := coalesce(p_group->>'id', 'league');
  tie_key text;
  resolution jsonb;
  current_signature jsonb;
begin
  select '[' || coalesce(string_agg(to_json(id)::text, ',' order by id collate "C"), '') || ']'
    into tie_key from jsonb_array_elements_text(p_entrant_ids) ids(id);
  resolution := p_category->'tieResolutions'->scope->tie_key;
  if jsonb_typeof(resolution->'order') <> 'array'
     or jsonb_array_length(resolution->'order') <> jsonb_array_length(p_entrant_ids)
     or exists (
       select value from jsonb_array_elements_text(resolution->'order') ids(value)
       group by value having count(*) > 1
     )
     or exists (
       select value from jsonb_array_elements_text(resolution->'order') ids(value)
       except select value from jsonb_array_elements_text(p_entrant_ids) ids(value)
     )
     or exists (
       select value from jsonb_array_elements_text(p_entrant_ids) ids(value)
       except select value from jsonb_array_elements_text(resolution->'order') ids(value)
     ) then
    return null;
  end if;
  current_signature := app_private.tie_resolution_signature(p_category, p_group);
  if (resolution->>'signature') is null
     or (resolution->>'signature')::jsonb is distinct from current_signature then
    return null;
  end if;
  return resolution->'order';
exception when others then
  return null;
end;
$$;

create or replace function app_private.group_standings(p_category jsonb, p_group jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with scoring as (
    select p_category->'scoring' as value,
      coalesce(p_category->'scoring'->'tieBreakers',
        '["matchPoints","matchWins","gameDifference","pointDifference","pointsScored"]'::jsonb) as tie_breakers
  ), entrants as (
    select e.key as id, e.value->>'name' as name
    from jsonb_each(case when p_category->>'type' = 'singles'
      then p_category->'participants' else p_category->'teams' end) e
    where p_group is null or coalesce(p_group->'entrantIds', '[]'::jsonb) ? e.key
  ), complete_matches as (
    select m.value as data,
      m.value->>'t1' as first_id,
      m.value->>'t2' as second_id,
      case when m.value->>'legacySingleGame' = 'true' then
        case when (m.value->'games'->0->>'s1')::numeric = (m.value->'games'->0->>'s2')::numeric then null
          when (m.value->'games'->0->>'s1')::numeric > (m.value->'games'->0->>'s2')::numeric then 0 else 1 end
        else (app_private.score_result(m.value->'games', (select value from scoring))->>'winnerIndex')::integer
      end as winner
    from jsonb_each(coalesce(p_category->'matches', '{}'::jsonb)) m
    where (p_group is null or m.value->>'groupId' = p_group->>'id')
      and (
        app_private.score_is_complete(m.value->'games', (select value from scoring))
        or (m.value->>'legacySingleGame' = 'true'
          and coalesce(m.value->'games'->0->>'s1', '') ~ '^[0-9]+$'
          and coalesce(m.value->'games'->0->>'s2', '') ~ '^[0-9]+$')
      )
  ), match_stats as (
    select data, first_id, second_id, winner,
      (select coalesce(sum((g.value->>'s1')::numeric), 0) from jsonb_array_elements(data->'games') g) as first_points,
      (select coalesce(sum((g.value->>'s2')::numeric), 0) from jsonb_array_elements(data->'games') g) as second_points,
      case when data->>'legacySingleGame' = 'true' then
        case when winner = 0 then 1 else 0 end
        else (select count(*) from jsonb_array_elements(data->'games') g
          where (g.value->>'s1')::numeric > (g.value->>'s2')::numeric) end as first_games,
      case when data->>'legacySingleGame' = 'true' then
        case when winner = 1 then 1 else 0 end
        else (select count(*) from jsonb_array_elements(data->'games') g
          where (g.value->>'s2')::numeric > (g.value->>'s1')::numeric) end as second_games
    from complete_matches
  ), sides as (
    select first_id as id, winner, first_points as scored, second_points as conceded,
      first_games as games_won, second_games as games_lost from match_stats
    union all
    select second_id, case when winner is null then null when winner = 0 then 1 else 0 end,
      second_points, first_points, second_games, first_games from match_stats
  ), totals as (
    select e.id, e.name, count(s.id) as played,
      count(*) filter (where s.winner = 0) as wins,
      count(*) filter (where s.winner = 1) as losses,
      count(*) filter (where s.winner is null and s.id is not null) as draws,
      coalesce(sum(s.games_won), 0) as games_won,
      coalesce(sum(s.games_lost), 0) as games_lost,
      coalesce(sum(s.scored), 0) as points_for,
      coalesce(sum(s.conceded), 0) as points_against,
      coalesce(sum(case when s.id is null then 0
        when s.winner = 0 then coalesce((select (value->>'winPoints')::integer from scoring), 2)
        when s.winner = 1 then coalesce((select (value->>'lossPoints')::integer from scoring), 0)
        else coalesce((select (value->>'drawPoints')::integer from scoring), 0) end), 0) as match_points
    from entrants e left join sides s on s.id = e.id group by e.id, e.name
  ), ordered as (
    select totals.*,
      array[
        coalesce(case (select tie_breakers->>0 from scoring)
          when 'matchPoints' then match_points when 'matchWins' then wins
          when 'gameDifference' then games_won - games_lost
          when 'pointDifference' then points_for - points_against when 'pointsScored' then points_for end, 0),
        coalesce(case (select tie_breakers->>1 from scoring)
          when 'matchPoints' then match_points when 'matchWins' then wins
          when 'gameDifference' then games_won - games_lost
          when 'pointDifference' then points_for - points_against when 'pointsScored' then points_for end, 0),
        coalesce(case (select tie_breakers->>2 from scoring)
          when 'matchPoints' then match_points when 'matchWins' then wins
          when 'gameDifference' then games_won - games_lost
          when 'pointDifference' then points_for - points_against when 'pointsScored' then points_for end, 0),
        coalesce(case (select tie_breakers->>3 from scoring)
          when 'matchPoints' then match_points when 'matchWins' then wins
          when 'gameDifference' then games_won - games_lost
          when 'pointDifference' then points_for - points_against when 'pointsScored' then points_for end, 0),
        coalesce(case (select tie_breakers->>4 from scoring)
          when 'matchPoints' then match_points when 'matchWins' then wins
          when 'gameDifference' then games_won - games_lost
          when 'pointDifference' then points_for - points_against when 'pointsScored' then points_for end, 0)
      ] as rank_key
    from totals
  ), ties as (
    select rank_key, jsonb_agg(id order by id collate "C") as entrant_ids
    from ordered group by rank_key having count(*) > 1
  ), resolutions as (
    select rank_key, app_private.manual_tie_order(p_category, p_group, entrant_ids) as manual_order
    from ties
  ), ranked as (
    select o.*, r.manual_order, p.position
    from ordered o
    left join resolutions r using (rank_key)
    left join lateral (
      select ordinality as position
      from jsonb_array_elements_text(r.manual_order) with ordinality
      where value = o.id
    ) p on true
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'name', name, 'played', played, 'wins', wins, 'losses', losses, 'draws', draws,
    'matchPoints', match_points, 'gameDifference', games_won - games_lost,
    'pointDifference', points_for - points_against, 'rankKey', to_jsonb(rank_key)
  ) order by rank_key desc, position nulls last, name), '[]'::jsonb)
  from ranked;
$$;

create or replace function app_private.league_champion_id(p_category jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  fixtures jsonb := p_category->'fixtures';
  entries jsonb := case when p_category->>'type' = 'singles'
    then p_category->'participants' else p_category->'teams' end;
  group_key text;
  group_value jsonb;
  fixture_group jsonb;
  group_format text;
  entrant_id text;
  expected_matches integer;
  actual_matches integer;
  entrant_count integer;
  assigned_count integer;
  assigned_unique integer;
  standings jsonb;
  top_entry jsonb;
  second_entry jsonb;
  tied_ids jsonb;
begin
  select count(*) into entrant_count from jsonb_object_keys(coalesce(entries, '{}'::jsonb));
  if entrant_count = 0 or jsonb_typeof(p_category->'groups') <> 'object'
     or p_category->'groups' = '{}'::jsonb
     or jsonb_typeof(fixtures) <> 'object'
     or jsonb_typeof(fixtures->'groups') <> 'object'
     or coalesce(fixtures->>'roundRobinType', '') not in ('single', 'double', 'partial') then
    return null;
  end if;
  select count(*), count(distinct e.value)
    into assigned_count, assigned_unique
    from jsonb_each(p_category->'groups') g
    cross join lateral jsonb_array_elements_text(coalesce(g.value->'entrantIds', '[]'::jsonb)) e;
  if assigned_count <> entrant_count or assigned_unique <> entrant_count
     or exists (
       select key from jsonb_object_keys(entries) entrants(key)
       where not exists (
         select 1 from jsonb_each(p_category->'groups') g
         where coalesce(g.value->'entrantIds', '[]'::jsonb) ? entrants.key
       )
     ) then
    return null;
  end if;

  for group_key, group_value in select key, value from jsonb_each(p_category->'groups') loop
    fixture_group := fixtures->'groups'->group_key;
    group_format := coalesce(fixture_group->>'roundRobinType', fixtures->>'roundRobinType');
    if jsonb_typeof(fixture_group) <> 'object'
       or coalesce(group_format, '') not in ('single', 'double', 'partial') then
      return null;
    end if;
    select count(*) into entrant_count
      from jsonb_array_elements_text(coalesce(group_value->'entrantIds', '[]'::jsonb));
    select count(*) into actual_matches from jsonb_each(coalesce(p_category->'matches', '{}'::jsonb)) m
      where m.value->>'groupId' = group_key;
    if group_format = 'partial' then
      if coalesce(fixture_group->>'matchesPerTeam', '') !~ '^[0-9]+$' then return null; end if;
      for entrant_id in select value from jsonb_array_elements_text(coalesce(group_value->'entrantIds', '[]'::jsonb)) loop
        select count(*) into expected_matches
          from jsonb_each(coalesce(p_category->'matches', '{}'::jsonb)) m
          where m.value->>'groupId' = group_key
            and (m.value->>'t1' = entrant_id or m.value->>'t2' = entrant_id);
        if expected_matches <> (fixture_group->>'matchesPerTeam')::integer then return null; end if;
      end loop;
    else
      expected_matches := entrant_count * (entrant_count - 1) / 2
        * case when group_format = 'double' then 2 else 1 end;
      if actual_matches <> expected_matches then return null; end if;
    end if;
  end loop;

  if exists (
    select 1 from jsonb_each(coalesce(p_category->'matches', '{}'::jsonb)) m
    where not exists (
      select 1 from jsonb_each(p_category->'groups') g
      where g.key = m.value->>'groupId'
        and coalesce(g.value->'entrantIds', '[]'::jsonb) ? (m.value->>'t1')
        and coalesce(g.value->'entrantIds', '[]'::jsonb) ? (m.value->>'t2')
    )
      or m.value->>'t1' is null or m.value->>'t2' is null
      or m.value->>'t1' = m.value->>'t2'
      or coalesce(m.value->>'leg', '') !~ '^[0-9]+$'
      or (m.value->>'leg')::integer < 1
      or (m.value->>'leg')::integer > case
        when coalesce(fixtures->'groups'->(m.value->>'groupId')->>'roundRobinType',
          fixtures->>'roundRobinType') = 'double' then 2 else 1 end
  ) or exists (
    select 1
    from jsonb_each(coalesce(p_category->'matches', '{}'::jsonb)) m
    group by m.value->>'groupId',
      least(m.value->>'t1', m.value->>'t2'),
      greatest(m.value->>'t1', m.value->>'t2'),
      case when coalesce(fixtures->'groups'->(m.value->>'groupId')->>'roundRobinType',
        fixtures->>'roundRobinType') = 'partial' then 0 else (m.value->>'leg')::integer end
    having count(*) > 1
  ) or exists (
    select 1 from jsonb_each(coalesce(p_category->'matches', '{}'::jsonb)) m
    where not (
      app_private.score_is_complete(m.value->'games', p_category->'scoring')
      or (m.value->>'legacySingleGame' = 'true'
        and jsonb_array_length(coalesce(m.value->'games', '[]'::jsonb)) = 1
        and coalesce(m.value->'games'->0->>'s1', '') ~ '^[0-9]+$'
        and coalesce(m.value->'games'->0->>'s2', '') ~ '^[0-9]+$')
    )
  ) then
    return null;
  end if;

  standings := app_private.group_standings(p_category, null);
  top_entry := standings->0;
  second_entry := standings->1;
  if top_entry is null then return null; end if;
  if second_entry is not null and top_entry->'rankKey' = second_entry->'rankKey' then
    select jsonb_agg(value->'id') into tied_ids
      from jsonb_array_elements(standings) entries(value)
      where value->'rankKey' = top_entry->'rankKey';
    if app_private.manual_tie_order(p_category, null, tied_ids) is null then return null; end if;
  end if;
  return top_entry->>'id';
end;
$$;

create or replace function app_private.public_category_champion_id(p_category jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  final_match jsonb;
  final_match_id text;
  winner_id text;
begin
  select key, value into final_match_id, final_match
    from jsonb_each(coalesce(p_category->'playoffs'->'matches', '{}'::jsonb))
    order by case when coalesce(value->>'round', '') ~ '^-?[0-9]+$'
      then (value->>'round')::integer else 0 end desc, key collate "C"
    limit 1;
  if final_match is null then return app_private.league_champion_id(p_category); end if;
  winner_id := app_private.resolve_playoff_participant(
    p_category->'playoffs', jsonb_build_object('sourceMatchId', final_match_id, 'outcome', 'winner'),
    p_category->'scoring'
  );
  if winner_id is not null then return winner_id; end if;
  return null;
end;
$$;

create or replace function app_private.safe_public_projection(p_tournament jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  category_key text;
  category jsonb;
  group_value jsonb;
  match_value jsonb;
  standings_value jsonb;
  champion_id text;
  entries jsonb;
  categories jsonb := '[]'::jsonb;
  groups jsonb;
  matches jsonb;
begin
  for category_key, category in select key, value from jsonb_each(coalesce(p_tournament->'categories', '{}'::jsonb)) loop
    groups := '[]'::jsonb;
    for group_value in select value from jsonb_each(coalesce(category->'groups', '{}'::jsonb)) loop
      select coalesce(jsonb_agg(jsonb_build_object(
        'name', value->'name', 'played', value->'played', 'wins', value->'wins',
        'losses', value->'losses', 'draws', value->'draws', 'matchPoints', value->'matchPoints',
        'gameDifference', value->'gameDifference', 'pointDifference', value->'pointDifference'
      ) order by ordinal), '[]'::jsonb) into standings_value
      from jsonb_array_elements(app_private.group_standings(category, group_value))
        with ordinality standings(value, ordinal);
      groups := groups || jsonb_build_array(jsonb_build_object(
        'name', group_value->>'name',
        'standings', standings_value
      ));
    end loop;
    matches := '[]'::jsonb;
    for match_value in select value from jsonb_each(coalesce(category->'matches', '{}'::jsonb)) loop
      matches := matches || jsonb_build_array(app_private.public_match_projection(category, match_value, 'group'));
    end loop;
    for match_value in select value from jsonb_each(coalesce(category->'playoffs'->'matches', '{}'::jsonb)) loop
      matches := matches || jsonb_build_array(app_private.public_match_projection(category, match_value, 'playoff'));
    end loop;
    entries := case when category->>'type' = 'singles'
      then category->'participants' else category->'teams' end;
    champion_id := app_private.public_category_champion_id(category);
    categories := categories || jsonb_build_array(jsonb_build_object(
      'id', category_key, 'name', category->>'name', 'type', category->>'type',
      'champion', coalesce(entries->champion_id->>'name', ''),
      'groups', groups, 'matches', matches
    ));
  end loop;
  return jsonb_build_object(
    'id', p_tournament->>'id',
    'name', p_tournament->>'name',
    'status', 'published',
    'startDate', coalesce(p_tournament->>'startDate', ''),
    'endDate', coalesce(p_tournament->>'endDate', ''),
    'categories', categories
  );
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
    if tournament->>'status' = 'published' then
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
    if tournament is null then continue; end if;
    output_categories := '[]'::jsonb;
    for category_id, category in select key, value from jsonb_each(coalesce(tournament->'categories', '{}'::jsonb)) loop
      entries := case when category->>'type' = 'singles' then category->'participants' else category->'teams' end;
      output_matches := '[]'::jsonb;
      for match_id, match in select key, value from jsonb_each(coalesce(category->'matches', '{}'::jsonb)) loop
        name_one := coalesce(entries->(match->>'t1')->>'name', '');
        name_two := coalesce(entries->(match->>'t2')->>'name', '');
        output_matches := output_matches || jsonb_build_array(jsonb_build_object(
          'id', match_id, 'stage', 'group',
          'group', coalesce(category->'groups'->(match->>'groupId')->>'name', ''),
          'title', '', 'round', match->'round', 'leg', match->'leg',
          'first', name_one, 'second', name_two,
          'time', coalesce(match->>'time', ''), 'court', coalesce(match->>'court', ''),
          'games', coalesce(match->'games', '[]'::jsonb), 'scoring', category->'scoring',
          'complete', app_private.score_is_complete(match->'games', category->'scoring'),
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
          'games', coalesce(match->'games', '[]'::jsonb), 'scoring', scoring,
          'complete', app_private.score_is_complete(match->'games', scoring),
          'submittedByMe', match->>'scoreSubmittedBy' = caller::text,
          'submittedAt', case when match->>'scoreSubmittedBy' = caller::text then coalesce(match->>'scoreSubmittedAt', '') else '' end
        ));
      end loop;
      output_categories := output_categories || jsonb_build_array(jsonb_build_object(
        'id', category_id, 'name', category->>'name', 'matches', output_matches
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
  category := tournament->'categories'->p_category_id;
  if p_stage = 'group' then
    match_path := array['tournaments', p_tournament_id, 'categories', p_category_id, 'matches', p_match_id];
  else
    match_path := array['tournaments', p_tournament_id, 'categories', p_category_id, 'playoffs', 'matches', p_match_id];
  end if;
  match := store #> match_path;
  if category is null or match is null then raise exception 'Assigned match was not found.' using errcode = 'P0002'; end if;
  entries := case when category->>'type' = 'singles' then category->'participants' else category->'teams' end;
  scoring := case when p_stage = 'playoff'
    and category->'playoffs'->'scoring' is not null
    and category->'playoffs'->'scoring' <> 'null'::jsonb
    then category->'playoffs'->'scoring' else category->'scoring' end;
  if p_stage = 'playoff' then
    first_id := app_private.resolve_playoff_participant(category->'playoffs', match->'t1', category->'scoring');
    second_id := app_private.resolve_playoff_participant(category->'playoffs', match->'t2', category->'scoring');
    if first_id is null or second_id is null or first_id = second_id
       or entries->first_id is null or entries->second_id is null then
      raise exception 'Playoff participants are not decided.' using errcode = '23514';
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
  score := app_private.score_result(p_games, scoring);
  existing_complete := app_private.score_is_complete(match->'games', scoring)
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

revoke all on function public.is_tournament_manager() from public, anon;
revoke all on function public.is_assigned_scorer(text) from public, anon;
revoke all on function public.get_access() from public, anon;
revoke all on function public.list_organizers() from public, anon;
revoke all on function public.manage_organizer(text, text) from public, anon;
revoke all on function public.claim_organizer_invitation() from public, anon;
revoke all on function public.invite_scorer(text, text[]) from public, anon;
revoke all on function public.claim_scorer_invitation() from public, anon;
revoke all on function public.request_scorer_access() from public, anon;
revoke all on function public.list_scorer_access() from public, anon;
revoke all on function public.review_scorer_request(text, uuid, text[]) from public, anon;
revoke all on function public.revoke_scorer(uuid) from public, anon;
revoke all on function public.load_tournament_store() from public, anon;
revoke all on function public.save_tournament_store(bigint, jsonb) from public, anon;
revoke all on function public.get_assigned_tournaments() from public, anon;
revoke all on function public.submit_match_score(bigint, text, text, text, text, jsonb) from public, anon;
grant execute on function public.is_tournament_manager() to authenticated;
grant execute on function public.is_assigned_scorer(text) to authenticated;
grant execute on function public.get_access() to authenticated;
grant execute on function public.list_organizers() to authenticated;
grant execute on function public.manage_organizer(text, text) to authenticated;
grant execute on function public.claim_organizer_invitation() to authenticated;
grant execute on function public.invite_scorer(text, text[]) to authenticated;
grant execute on function public.claim_scorer_invitation() to authenticated;
grant execute on function public.request_scorer_access() to authenticated;
grant execute on function public.list_scorer_access() to authenticated;
grant execute on function public.review_scorer_request(text, uuid, text[]) to authenticated;
grant execute on function public.revoke_scorer(uuid) to authenticated;
grant execute on function public.load_tournament_store() to authenticated;
grant execute on function public.save_tournament_store(bigint, jsonb) to authenticated;
grant execute on function public.get_assigned_tournaments() to authenticated;
grant execute on function public.submit_match_score(bigint, text, text, text, text, jsonb) to authenticated;
grant select on public.tournament_events to authenticated;
grant select on public.published_tournaments to anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tournament_events'
  ) then
    alter publication supabase_realtime add table public.tournament_events;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'scorer_access_events'
  ) then
    alter publication supabase_realtime add table public.scorer_access_events;
  end if;
end;
$$;
