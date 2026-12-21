-- Stage-specific match formats. Repo only: do not apply to production
-- without explicit approval (migration-history repair still required first).
-- No table/column/RLS changes; stageFormats round-trips inside scoring JSONB.
-- Categories without stageFormats keep saved base rules for every stage.

create or replace function app_private.stage_for_match(p_match jsonb)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_match->>'stage' in ('group','semifinal','final','thirdPlace') then p_match->>'stage'
    when p_match->>'id' = 'THIRD' or coalesce(p_match->>'title','') ilike '%third%place%' then 'thirdPlace'
    when p_match->>'id' = 'FINAL' or p_match->>'title' = 'Final' then 'final'
    when coalesce(p_match->>'id','') ~ '^SF[0-9]+$' or coalesce(p_match->>'title','') ilike 'Semifinal%' then 'semifinal'
    when coalesce(p_match->>'id','') ~ '^R[0-9]+M[0-9]+$' or p_match->>'id' in ('Q1','Q2','EL') then 'semifinal'
    else 'group' end
$$;

create or replace function app_private.stage_scoring(p_scoring jsonb, p_match jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case when p_scoring->'stageFormats' is null then p_scoring
    else p_scoring || coalesce(
      p_scoring->'stageFormats'->app_private.stage_for_match(p_match),
      p_scoring->'stageFormats'->'group', '{}'::jsonb) end
$$;

create or replace function app_private.validate_stage_formats(p_scoring jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare stage text; f jsonb;
begin
  if p_scoring->'stageFormats' is null then return; end if;
  if jsonb_typeof(p_scoring->'stageFormats') <> 'object' then
    raise exception 'Invalid stage scoring formats.' using errcode='22023'; end if;
  foreach stage in array array['group','semifinal','final','thirdPlace'] loop
    f := p_scoring->'stageFormats'->stage;
    if f is null then continue; end if;
    if jsonb_typeof(f) <> 'object'
       or coalesce(f->>'gamesPerMatch','') not in ('1','3')
       or coalesce(f->>'gamePointsToWin','') !~ '^[0-9]+$' or (f->>'gamePointsToWin')::int < 1
       or coalesce(f->>'winningMargin','') !~ '^[0-9]+$'
       or (f->>'winningMargin')::int < 1
       or (f->>'winningMargin')::int > (f->>'gamePointsToWin')::int
       or (f->'maxPoints' is not null and f->'maxPoints' <> 'null'::jsonb
           and (coalesce(f->>'maxPoints','') !~ '^[0-9]+$'
                or (f->>'maxPoints')::int < (f->>'gamePointsToWin')::int)) then
      raise exception 'Invalid % scoring format.', stage using errcode='22023';
    end if;
  end loop;
end $$;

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
  -- Callers pass effective stage scoring (stage_scoring applied there);
  -- do NOT re-apply group format here or semifinal/final rules are lost.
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
    -- Generic reachable-terminal check: previous rally state must not
    -- already be terminal (rejects 21-21/22-20 margin 1, 23-20/30-30 margin 2).
    if least(score_one, score_two) >= target and margin = 1 then
      raise exception 'Score is impossible under these rules.' using errcode = '22023';
    end if;
    if not (abs(score_one - score_two) > 0 and greatest(score_one, score_two) >= target
       and (abs(score_one - score_two) >= margin
            or (max_points is not null and greatest(score_one, score_two) = max_points))) then
      raise exception 'Every submitted game must be complete.' using errcode = '22023';
    end if;
    if abs(score_one - score_two) - 1 > 0 and greatest(score_one, score_two) - 1 >= target
       and (abs(score_one - score_two) - 1 >= margin
            or (max_points is not null and greatest(score_one, score_two) - 1 = max_points)) then
      raise exception 'Score is impossible: game would already have ended.' using errcode = '22023';
    end if;
    game_winner := case when score_one > score_two then 0 else 1 end;
    games_won[game_winner + 1] := games_won[game_winner + 1] + 1;
    if games_won[game_winner + 1] >= floor(games_per_match / 2.0) + 1 then winner := game_winner; end if;
    normalized := normalized || jsonb_build_array(jsonb_build_object('s1', score_one::text, 's2', score_two::text));
  end loop;
  if winner < 0 then raise exception 'Enter enough games to decide the match.' using errcode = '22023'; end if;
  return jsonb_build_object('games', normalized, 'winnerIndex', winner);
end;
$$;

create or replace function app_private.match_outcome(p_match jsonb, p_scoring jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  status text := p_match->>'status';
  result_type text := p_match->>'resultType';
  games jsonb := coalesce(p_match->'games', '[]'::jsonb);
  first_points numeric := 0;
  second_points numeric := 0;
  first_games integer := 0;
  second_games integer := 0;
  winner integer := null;
  is_draw boolean := false;
  complete boolean := false;
  official boolean := false;
  score jsonb;
begin
  if jsonb_typeof(games) = 'array' then
    select coalesce(sum(case when coalesce(g.value->>'s1','') ~ '^[0-9]+$'
        then (g.value->>'s1')::numeric else 0 end),0),
      coalesce(sum(case when coalesce(g.value->>'s2','') ~ '^[0-9]+$'
        then (g.value->>'s2')::numeric else 0 end),0),
      count(*) filter (where coalesce(g.value->>'s1','') ~ '^[0-9]+$'
        and coalesce(g.value->>'s2','') ~ '^[0-9]+$'
        and (g.value->>'s1')::numeric > (g.value->>'s2')::numeric),
      count(*) filter (where coalesce(g.value->>'s1','') ~ '^[0-9]+$'
        and coalesce(g.value->>'s2','') ~ '^[0-9]+$'
        and (g.value->>'s2')::numeric > (g.value->>'s1')::numeric)
      into first_points, second_points, first_games, second_games
      from jsonb_array_elements(games) g;
  end if;

  if status is not null then
    if status in ('scheduled','in-progress','suspended') then
      return jsonb_build_object('valid', result_type is null or result_type='no-result',
        'complete', false, 'unresolved', true, 'status', status,
        'resultType', result_type, 'officialScore', false,
        'winnerIndex', null, 'isDraw', false,
        'pointsScored', jsonb_build_array(0,0), 'gamesWon', jsonb_build_array(0,0));
    elsif status = 'cancelled' then
      return jsonb_build_object('valid', result_type is null or result_type='no-result',
        'complete', false, 'cancelled', true, 'unresolved', false, 'status', status,
        'resultType', 'no-result', 'officialScore', false,
        'winnerIndex', null, 'isDraw', false,
        'pointsScored', jsonb_build_array(0,0), 'gamesWon', jsonb_build_array(0,0));
    elsif status <> 'completed' then
      return jsonb_build_object('valid', false, 'complete', false, 'status', status);
    elsif result_type = 'draw' then
      official := coalesce((p_match->>'officialScore')::boolean, false);
      return jsonb_build_object('valid', true, 'complete', true, 'unresolved', false,
        'status', status, 'resultType', 'draw', 'officialScore', official,
        'winnerIndex', null, 'isDraw', true,
        'pointsScored', case when official then jsonb_build_array(first_points,second_points)
          else jsonb_build_array(0,0) end,
        'gamesWon', case when official then jsonb_build_array(first_games,second_games)
          else jsonb_build_array(0,0) end);
    elsif result_type in ('walkover','retirement','disqualification') then
      winner := case when p_match->>'winnerId' = p_match->>'t1' then 0
                     when p_match->>'winnerId' = p_match->>'t2' then 1 else null end;
      official := result_type='retirement' and coalesce((p_match->>'officialScore')::boolean,false);
      return jsonb_build_object('valid', winner is not null, 'complete', winner is not null,
        'unresolved', winner is null, 'status', status, 'resultType', result_type,
        'officialScore', official, 'winnerIndex', winner, 'isDraw', false,
        'pointsScored', case when official then jsonb_build_array(first_points,second_points) else jsonb_build_array(0,0) end,
        'gamesWon', case when official then jsonb_build_array(first_games,second_games) else jsonb_build_array(0,0) end);
    elsif result_type is not null and result_type <> 'win' then
      return jsonb_build_object('valid', false, 'complete', false, 'status', status);
    end if;
  end if;

  if p_match->>'legacySingleGame' = 'true' then
    if jsonb_array_length(games) <> 1
       or coalesce(games->0->>'s1','') !~ '^[0-9]+$'
       or coalesce(games->0->>'s2','') !~ '^[0-9]+$' then
      return jsonb_build_object('valid', false, 'complete', false);
    end if;
    is_draw := first_points = second_points;
    winner := case when is_draw then null when first_points > second_points then 0 else 1 end;
    return jsonb_build_object('valid', true, 'complete', true, 'unresolved', false,
      'status', 'completed', 'resultType', case when is_draw then 'draw' else 'win' end,
      'officialScore', true, 'winnerIndex', winner, 'isDraw', is_draw,
      'pointsScored', jsonb_build_array(first_points,second_points),
      'gamesWon', jsonb_build_array(case when winner=0 then 1 else 0 end,
        case when winner=1 then 1 else 0 end));
  end if;

  begin
    score := app_private.score_result(games, app_private.stage_scoring(p_scoring, p_match));
    winner := (score->>'winnerIndex')::integer;
    complete := true;
  exception when others then
    complete := false;
  end;
  return jsonb_build_object('valid', true, 'complete', complete,
    'unresolved', not complete,
    'status', coalesce(status, case when complete then 'completed'
      when jsonb_array_length(games)>0 then 'in-progress' else 'scheduled' end),
    'resultType', coalesce(result_type, case when complete then 'win' else null end),
    'officialScore', complete, 'winnerIndex', winner, 'isDraw', false,
    'pointsScored', jsonb_build_array(first_points,second_points),
    'gamesWon', jsonb_build_array(first_games,second_games));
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
    app_private.stage_scoring(case when p_playoffs->'scoring' is null or p_playoffs->'scoring' = 'null'::jsonb
      then p_scoring else p_playoffs->'scoring' end, source_match));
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

create or replace function app_private.validate_fixed_match_store(p_store jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  tournament jsonb;
  category jsonb;
  entries jsonb;
  fixed jsonb;
  entrant_ids jsonb;
  match_value jsonb;
  entrant_id text;
  degree integer;
  requested integer;
  adjustment jsonb;
begin
  for tournament in select value from jsonb_each(coalesce(p_store->'tournaments','{}'::jsonb)) loop
    for category in select value from jsonb_each(coalesce(tournament->'categories','{}'::jsonb)) loop
      if coalesce(category->>'format','group-round-robin')
          not in ('group-round-robin','single-league-fixed-matches') then
        raise exception 'Invalid category format.' using errcode='22023';
      end if;
      if category->'scoring' ? 'policyVersion'
         and (jsonb_typeof(category->'scoring'->'policyVersion') <> 'number'
           or category->'scoring'->>'policyVersion' not in ('1','2')) then
        raise exception 'Unsupported scoring policy version.' using errcode='22023';
      end if;
      if category->'scoring'->>'policyVersion' = '2' then
        if coalesce(category->'scoring'->>'winPoints','') <> '2'
           or coalesce(category->'scoring'->>'drawPoints','') <> '1'
           or coalesce(category->'scoring'->>'lossPoints','') <> '0'
           or category->'scoring'->'tieBreakers' is distinct from
             '["matchPoints","pointDifference","headToHead","pointsScored","matchWins"]'::jsonb then
          raise exception 'Invalid scoring policy version 2.' using errcode='22023';
        end if;
      end if;
      perform app_private.validate_stage_formats(category->'scoring');
      perform app_private.validate_stage_formats(coalesce(category->'playoffs'->'scoring', category->'scoring'));
      for match_value in select value from jsonb_each(coalesce(category->'playoffs'->'matches','{}'::jsonb)) loop
        if not coalesce((app_private.match_outcome(match_value,
            coalesce(category->'playoffs'->'scoring', category->'scoring'))->>'valid')::boolean,false) then
          raise exception 'Invalid playoff match status/result combination.' using errcode='22023';
        end if;
      end loop;
      for match_value in select value from jsonb_each(coalesce(category->'matches','{}'::jsonb)) loop
        if match_value->>'status' is not null
           and match_value->>'status' not in ('scheduled','in-progress','suspended','completed','cancelled') then
          raise exception 'Invalid match status.' using errcode='22023';
        end if;
        if match_value->>'resultType' is not null
           and match_value->>'resultType' not in ('win','draw','no-result','walkover','retirement','disqualification') then
          raise exception 'Invalid match result type.' using errcode='22023';
        end if;
        if match_value->>'status' is null and match_value->>'resultType' is not null then
          raise exception 'Match result type requires a status.' using errcode='22023';
        end if;
        if match_value ? 'officialScore'
           and jsonb_typeof(match_value->'officialScore') <> 'boolean' then
          raise exception 'Invalid official-score marker.' using errcode='22023';
        end if;
        if match_value ? 'retainedPartialScore'
           and jsonb_typeof(match_value->'retainedPartialScore') <> 'boolean' then
          raise exception 'Invalid retained-score marker.' using errcode='22023';
        end if;
        if match_value->>'status' = 'completed'
           and match_value->>'resultType' = 'draw'
           and coalesce(match_value->>'officialScore','false') <> 'true'
           and coalesce(match_value->>'retainedPartialScore','false') <> 'true'
           and exists (
             select 1 from jsonb_array_elements(
               case when jsonb_typeof(match_value->'games') = 'array'
                 then match_value->'games' else '[]'::jsonb end) game
             where coalesce(game->>'s1','') <> '' or coalesce(game->>'s2','') <> ''
           ) then
          raise exception 'Administrative draw has an unmarked retained score.'
            using errcode='22023';
        end if;
        if not coalesce((app_private.match_outcome(match_value, category->'scoring')->>'valid')::boolean,false) then
          raise exception 'Invalid match status/result combination.' using errcode='22023';
        end if;
      end loop;
      if coalesce(category->>'format','group-round-robin') <> 'single-league-fixed-matches' then
        if category->'fixedLeague' is not null and category->'fixedLeague' <> 'null'::jsonb then
          raise exception 'Fixed league settings require the fixed format.' using errcode='22023';
        end if;
        continue;
      end if;
      fixed := category->'fixedLeague';
      entries := case when category->>'type'='singles' then category->'participants' else category->'teams' end;
      if jsonb_typeof(fixed) <> 'object'
         or coalesce(category->'groups','{}'::jsonb) <> '{}'::jsonb
         or coalesce(fixed->>'matchesPerEntrant','') !~ '^[0-9]+$' then
        raise exception 'Invalid Fixed-Match League category.' using errcode='22023';
      end if;
      requested := (fixed->>'matchesPerEntrant')::integer;
      entrant_ids := coalesce(fixed->'entrantIds','[]'::jsonb);
      if requested < 1 or requested > 32 or jsonb_typeof(entrant_ids) <> 'array'
         or jsonb_array_length(entrant_ids) > 64
         or jsonb_typeof(fixed->'targetDegrees') <> 'object'
         or jsonb_typeof(fixed->'cancelledResolutionConfirmed') <> 'boolean' then
        raise exception 'Invalid Fixed-Match League configuration.' using errcode='22023';
      end if;
      if exists (select value from jsonb_array_elements_text(entrant_ids) ids(value)
          group by value having count(*)>1)
         or exists (select value from jsonb_array_elements_text(entrant_ids) ids(value)
          where entries->value is null)
         or (select count(*) from jsonb_object_keys(fixed->'targetDegrees'))
            <> jsonb_array_length(entrant_ids) then
        raise exception 'Invalid Fixed-Match League entrants.' using errcode='22023';
      end if;
      for entrant_id in select value from jsonb_array_elements_text(entrant_ids) loop
        if coalesce(fixed->'targetDegrees'->>entrant_id,'') !~ '^[0-9]+$' then
          raise exception 'Invalid Fixed-Match League target degree.' using errcode='22023';
        end if;
        degree := (fixed->'targetDegrees'->>entrant_id)::integer;
        if abs(degree-requested) > 1 then
          raise exception 'Fixed-Match League degrees are not fairly distributed.' using errcode='22023';
        end if;
      end loop;
      if jsonb_array_length(entrant_ids)>0
         and (jsonb_array_length(entrant_ids)*requested)%2=1 then
        adjustment := fixed->'adjustment';
        if jsonb_typeof(adjustment)<>'object'
           or adjustment->>'confirmed' <> 'true'
           or coalesce(adjustment->>'mode','') not in ('one-fewer','one-extra')
           or not (entrant_ids ? (adjustment->>'entrantId')) then
          raise exception 'Fixed-Match League adjustment confirmation is required.' using errcode='22023';
        end if;
        if (fixed->'targetDegrees'->>(adjustment->>'entrantId'))::integer
             <> requested + (case when adjustment->>'mode'='one-extra' then 1 else -1 end)
           or exists (
             select 1 from jsonb_array_elements_text(entrant_ids) ids(value)
             where ids.value <> adjustment->>'entrantId'
               and (fixed->'targetDegrees'->>ids.value)::integer <> requested
           ) then
          raise exception 'Fixed-Match League adjustment does not match target degrees.'
            using errcode='22023';
        end if;
      elsif fixed->'adjustment' is not null and fixed->'adjustment' <> 'null'::jsonb then
        raise exception 'Fixed-Match League adjustment is not required.' using errcode='22023';
      elsif jsonb_array_length(entrant_ids)>0
         and exists (
           select 1 from jsonb_array_elements_text(entrant_ids) ids(value)
           where (fixed->'targetDegrees'->>ids.value)::integer <> requested
         ) then
        raise exception 'Fixed-Match League target degrees do not match the request.'
          using errcode='22023';
      end if;
      if coalesce(category->'matches','{}'::jsonb) <> '{}'::jsonb then
        if category->'fixtures'->>'type' <> 'single-league-fixed-matches'
           or jsonb_typeof(fixed->'generation') <> 'object' then
          raise exception 'Fixed-Match League fixture metadata is required.' using errcode='22023';
        end if;
        -- Generation metadata must be complete and internally consistent.
        if not (fixed->'generation' ?& array[
              'seed','fixtureCount','rounds','repeatCount','byeCounts',
              'completedEntrantByes','repeatLowerBound','roundLowerBound',
              'minimumRematchesProven','minimumRoundsProven',
              'searchNodesUsed','searchBudget','budgetExhausted'])
           or coalesce(fixed->'generation'->>'seed','') !~ '^-?[0-9]+$'
           or coalesce(fixed->'generation'->>'fixtureCount','') !~ '^[0-9]+$'
           or coalesce(fixed->'generation'->>'rounds','') !~ '^[0-9]+$'
           or coalesce(fixed->'generation'->>'repeatCount','') !~ '^[0-9]+$'
           or coalesce(fixed->'generation'->>'completedEntrantByes','') !~ '^[0-9]+$'
           or coalesce(fixed->'generation'->>'repeatLowerBound','') !~ '^[0-9]+$'
           or coalesce(fixed->'generation'->>'roundLowerBound','') !~ '^[0-9]+$'
           or coalesce(fixed->'generation'->>'searchNodesUsed','') !~ '^[0-9]+$'
           or coalesce(fixed->'generation'->>'searchBudget','') !~ '^[0-9]+$'
           or jsonb_typeof(fixed->'generation'->'byeCounts') <> 'object'
           or jsonb_typeof(fixed->'generation'->'minimumRematchesProven') <> 'boolean'
           or jsonb_typeof(fixed->'generation'->'minimumRoundsProven') <> 'boolean'
           or jsonb_typeof(fixed->'generation'->'budgetExhausted') <> 'boolean'
           or (fixed->'generation'->>'fixtureCount')::integer
              <> (select count(*) from jsonb_object_keys(category->'matches'))
           or (fixed->'generation'->>'rounds')::integer < 1
           or (fixed->'generation'->>'rounds')::integer > 64
           or (fixed->'generation'->>'searchBudget')::integer < 1
           or (fixed->'generation'->>'searchBudget')::integer > 1000000
           or (fixed->'generation'->>'searchNodesUsed')::integer
              > (fixed->'generation'->>'searchBudget')::integer
           or (fixed->'generation'->>'repeatCount')::integer
              < (fixed->'generation'->>'repeatLowerBound')::integer
           or (fixed->'generation'->>'rounds')::integer
              < (fixed->'generation'->>'roundLowerBound')::integer
           or ((fixed->'generation'->>'minimumRematchesProven')::boolean
              <> ((fixed->'generation'->>'repeatCount')::integer
                = (fixed->'generation'->>'repeatLowerBound')::integer))
           or ((fixed->'generation'->>'minimumRoundsProven')::boolean
              <> ((fixed->'generation'->>'rounds')::integer
                = (fixed->'generation'->>'roundLowerBound')::integer))
           or (select count(*) from jsonb_object_keys(fixed->'generation'->'byeCounts'))
              <> jsonb_array_length(entrant_ids)
           or exists (
             select 1 from jsonb_array_elements_text(entrant_ids) ids(value)
             where coalesce(fixed->'generation'->'byeCounts'->>ids.value,'') !~ '^[0-9]+$'
                or (fixed->'generation'->'byeCounts'->>ids.value)::integer
                   <> (fixed->'generation'->>'rounds')::integer
                      - (fixed->'targetDegrees'->>ids.value)::integer
           ) then
          raise exception 'Invalid Fixed-Match League generation metadata.'
            using errcode='22023';
        end if;
        -- Fixture bye metadata must exactly describe non-playing entrants.
        if coalesce(category->'fixtures'->>'rounds','') !~ '^[0-9]+$'
           or (category->'fixtures'->>'rounds')::integer
              <> (fixed->'generation'->>'rounds')::integer
           or jsonb_typeof(category->'fixtures'->'byes') <> 'array'
           or jsonb_array_length(category->'fixtures'->'byes')
              <> (category->'fixtures'->>'rounds')::integer
                   * jsonb_array_length(entrant_ids)
                 - 2 * (select count(*) from jsonb_object_keys(category->'matches'))
           or exists (
             select 1 from jsonb_array_elements(category->'fixtures'->'byes') bye
             where jsonb_typeof(bye) <> 'object'
                or coalesce(bye->>'round','') !~ '^[0-9]+$'
                or (bye->>'round')::integer < 1
                or (bye->>'round')::integer > (category->'fixtures'->>'rounds')::integer
                or not (entrant_ids ? (bye->>'entrantId'))
                or exists (
                  select 1 from jsonb_each(category->'matches') m
                  where (m.value->>'round')::integer = (bye->>'round')::integer
                    and (m.value->>'t1' = bye->>'entrantId'
                      or m.value->>'t2' = bye->>'entrantId')
                )
           )
           or exists (
             select 1 from jsonb_array_elements(category->'fixtures'->'byes') bye
             group by bye->>'round', bye->>'entrantId' having count(*) > 1
           ) then
          raise exception 'Invalid Fixed-Match League fixture bye metadata.'
            using errcode='22023';
        end if;
        if exists (select 1 from jsonb_each(category->'matches') m
            where m.value->>'groupId' <> 'league'
               or m.value->>'t1' = m.value->>'t2'
               or not (entrant_ids ? (m.value->>'t1'))
               or not (entrant_ids ? (m.value->>'t2'))
               or coalesce(m.value->>'round','') !~ '^[0-9]+$'
               or (m.value->>'round')::integer < 1
               or (m.value->>'round')::integer > 64) then
          raise exception 'Invalid Fixed-Match League fixture.' using errcode='22023';
        end if;
        if exists (
          select 1 from (
            select m.value->>'round' as round, side.appearance_id
            from jsonb_each(category->'matches') m
            cross join lateral (values (m.value->>'t1'),(m.value->>'t2')) side(appearance_id)
          ) appearances group by round, appearance_id having count(*)>1
        ) then
          raise exception 'An entrant plays twice in a Fixed-Match League round.' using errcode='22023';
        end if;
        for entrant_id in select value from jsonb_array_elements_text(entrant_ids) loop
          select count(*) into degree from jsonb_each(category->'matches') m
            where m.value->>'t1'=entrant_id or m.value->>'t2'=entrant_id;
          if degree <> (fixed->'targetDegrees'->>entrant_id)::integer then
            raise exception 'Fixed-Match League schedule does not match target degrees.' using errcode='22023';
          end if;
        end loop;
      end if;
    end loop;
  end loop;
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
  outcome jsonb;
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
  outcome := app_private.match_outcome(p_match,
    case when p_stage='playoff' and p_category->'playoffs'->'scoring' is not null
      and p_category->'playoffs'->'scoring' <> 'null'::jsonb
      then p_category->'playoffs'->'scoring' else p_category->'scoring' end);
  return jsonb_build_object(
    'stage', p_stage,
    'stageLabel', case app_private.stage_for_match(p_match) when 'group' then 'Group Stage' when 'semifinal' then 'Semifinal' when 'final' then 'Final' else 'Third-place playoff' end,
    'group', case when p_stage = 'group' and p_category->>'format'='single-league-fixed-matches'
      then 'League'
      when p_stage = 'group'
      then coalesce(p_category->'groups'->(p_match->>'groupId')->>'name', '') else '' end,
    'title', coalesce(p_match->>'title', ''),
    'round', p_match->'round',
    'leg', p_match->'leg',
    'first', coalesce(entries->first_id->>'name', ''),
    'second', coalesce(entries->second_id->>'name', ''),
    'time', coalesce(p_match->>'time', ''),
    'court', coalesce(p_match->>'court', ''),
    'status', coalesce(p_match->>'status', outcome->>'status', 'scheduled'),
    'resultType', coalesce(p_match->>'resultType', outcome->>'resultType'),
    'officialScore', coalesce((outcome->>'officialScore')::boolean,false),
    'games', case when coalesce((outcome->>'complete')::boolean,false)
        and coalesce((outcome->>'officialScore')::boolean,false)
      then coalesce((
        select jsonb_agg(jsonb_build_object('first', g.value->'s1', 'second', g.value->'s2'))
        from jsonb_array_elements(coalesce(p_match->'games', '[]'::jsonb)) g
      ), '[]'::jsonb)
      else '[]'::jsonb end
  );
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

revoke all on function app_private.match_outcome(jsonb,jsonb) from public, anon, authenticated;
revoke all on function app_private.validate_fixed_match_store(jsonb) from public, anon, authenticated;
revoke all on function public.save_tournament_store(bigint,jsonb) from public, anon;
revoke all on function public.get_assigned_tournaments() from public, anon;
revoke all on function public.submit_match_score(bigint,text,text,text,text,jsonb) from public, anon;
grant execute on function public.save_tournament_store(bigint,jsonb) to authenticated;
grant execute on function public.get_assigned_tournaments() to authenticated;
grant execute on function public.submit_match_score(bigint,text,text,text,text,jsonb) to authenticated;
