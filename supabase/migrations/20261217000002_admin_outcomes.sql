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
    score := app_private.score_result(games, p_scoring);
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
