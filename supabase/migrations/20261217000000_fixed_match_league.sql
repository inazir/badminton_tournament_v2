-- Fixed-Match League compatibility for Supabase.
-- Prepared for local/staging verification. Do not apply to production without
-- separate approval and a verified backup/migration-history check.
-- No table, column or RLS changes: fixed-league fields already round-trip in
-- JSONB. This migration replaces semantic functions so validation, public
-- standings/projection and scorer submission understand the new format.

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
           and match_value->>'resultType' not in ('win','draw','no-result') then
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

create or replace function app_private.tie_resolution_signature(p_category jsonb, p_group jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  entrant_ids jsonb;
begin
  if coalesce(p_category->'scoring'->>'policyVersion','1') <> '2'
     and coalesce(p_category->>'format','group-round-robin') <> 'single-league-fixed-matches' then
    return (
      with entrants as (
        select value as id from jsonb_array_elements_text(coalesce(p_group->'entrantIds','[]'::jsonb))
          where p_group is not null
        union all
        select key from jsonb_each(case when p_category->>'type'='singles'
          then p_category->'participants' else p_category->'teams' end)
          where p_group is null
      )
      select jsonb_build_object(
        'scope', coalesce(p_group->>'id','league'),
        'entrantIds', coalesce((select jsonb_agg(id order by id collate "C") from entrants),'[]'::jsonb),
        'scoring', p_category->'scoring',
        'matches', coalesce((
          select jsonb_agg(jsonb_build_array(
            m.key,m.value->'groupId',m.value->'leg',m.value->'t1',m.value->'t2',
            m.value->'games',coalesce(m.value->'legacySingleGame'='true'::jsonb,false)
          ) order by m.key collate "C")
          from jsonb_each(coalesce(p_category->'matches','{}'::jsonb)) m
          where p_group is null or m.value->>'groupId'=p_group->>'id'
        ),'[]'::jsonb)
      )
    );
  end if;
  entrant_ids := case
    when p_group is not null then coalesce(p_group->'entrantIds','[]'::jsonb)
    when p_category->>'format'='single-league-fixed-matches'
      then coalesce(p_category->'fixedLeague'->'entrantIds','[]'::jsonb)
    else coalesce((select jsonb_agg(key order by key collate "C")
      from jsonb_each(case when p_category->>'type'='singles'
        then p_category->'participants' else p_category->'teams' end)),'[]'::jsonb)
    end;
  return jsonb_build_object(
    'scope', case when p_group is null then 'league' else 'group' end,
    'entrantIds', coalesce((select jsonb_agg(value order by value collate "C")
      from jsonb_array_elements_text(entrant_ids)),'[]'::jsonb),
    'policyVersion', 2,
    'matches', coalesce((
      select jsonb_agg(match_row order by match_row::text collate "C")
      from (
        select jsonb_build_array(
          m.key,m.value->>'t1',m.value->>'t2',m.value->>'status',m.value->>'resultType',
          coalesce(m.value->'officialScore'='true'::jsonb,false),
          case when coalesce((outcome->>'complete')::boolean,false)
            then outcome->'pointsScored' else jsonb_build_array(0,0) end,
          coalesce(m.value->'legacySingleGame'='true'::jsonb,false)
        ) as match_row
        from jsonb_each(coalesce(p_category->'matches','{}'::jsonb)) m
        cross join lateral (select app_private.match_outcome(m.value,p_category->'scoring') as outcome) o
        where (p_group is null or m.value->>'groupId'=p_group->>'id')
          and (p_category->>'format' <> 'single-league-fixed-matches'
            or p_group is not null or m.value->>'groupId'='league')
          and entrant_ids ? (m.value->>'t1')
          and entrant_ids ? (m.value->>'t2')
      ) rows
    ),'[]'::jsonb)
  );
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
      coalesce(p_category->'scoring'->>'policyVersion','1') = '2' as policy_two,
      coalesce(p_category->'scoring'->'tieBreakers',
        '["matchPoints","matchWins","gameDifference","pointDifference","pointsScored"]'::jsonb) as tie_breakers
  ), entrants as (
    select e.key as id, e.value->>'name' as name
    from jsonb_each(case when p_category->>'type' = 'singles'
      then p_category->'participants' else p_category->'teams' end) e
    where case
      when p_group is not null then coalesce(p_group->'entrantIds','[]'::jsonb) ? e.key
      when p_category->>'format' = 'single-league-fixed-matches'
        then coalesce(p_category->'fixedLeague'->'entrantIds','[]'::jsonb) ? e.key
      else true end
  ), outcomes as (
    select m.value as data, m.value->>'t1' as first_id, m.value->>'t2' as second_id,
      app_private.match_outcome(m.value, (select value from scoring)) as outcome
    from jsonb_each(coalesce(p_category->'matches','{}'::jsonb)) m
    where case
      when p_group is not null then m.value->>'groupId' = p_group->>'id'
      when p_category->>'format' = 'single-league-fixed-matches'
        then m.value->>'groupId' = 'league'
      else true end
  ), complete_matches as (
    select data, first_id, second_id,
      case when outcome->>'winnerIndex' is null then null
        else (outcome->>'winnerIndex')::integer end as winner,
      (outcome->'pointsScored'->>0)::numeric as first_points,
      (outcome->'pointsScored'->>1)::numeric as second_points,
      (outcome->'gamesWon'->>0)::integer as first_games,
      (outcome->'gamesWon'->>1)::integer as second_games
    from outcomes where coalesce((outcome->>'complete')::boolean,false)
  ), sides as (
    select first_id as id, winner, first_points as scored, second_points as conceded,
      first_games as games_won, second_games as games_lost from complete_matches
    union all
    select second_id, case when winner is null then null when winner=0 then 1 else 0 end,
      second_points, first_points, second_games, first_games from complete_matches
  ), totals as (
    select e.id, e.name, count(s.id) as played,
      count(*) filter (where s.winner=0) as wins,
      count(*) filter (where s.winner=1) as losses,
      count(*) filter (where s.winner is null and s.id is not null) as draws,
      coalesce(sum(s.games_won),0) as games_won,
      coalesce(sum(s.games_lost),0) as games_lost,
      coalesce(sum(s.scored),0) as points_for,
      coalesce(sum(s.conceded),0) as points_against,
      coalesce(sum(case when s.id is null then 0
        when (select policy_two from scoring) then
          case when s.winner=0 then 2 when s.winner is null then 1 else 0 end
        when s.winner=0 then coalesce(((select value from scoring)->>'winPoints')::integer,2)
        when s.winner=1 then coalesce(((select value from scoring)->>'lossPoints')::integer,0)
        else coalesce(((select value from scoring)->>'drawPoints')::integer,0) end),0) as match_points
    from entrants e left join sides s on s.id=e.id group by e.id,e.name
  ), blocked as (
    select totals.*,
      count(*) over (partition by match_points, points_for-points_against) as block_size
    from totals
  ), with_h2h as (
    select b.*,
      coalesce(h.h2h_points,0) as h2h_points,
      coalesce(h.h2h_for,0) as h2h_for,
      coalesce(h.h2h_against,0) as h2h_against
    from blocked b
    left join lateral (
      select sum(case
          when cm.winner is null then case when (select policy_two from scoring) then 1
            else coalesce(((select value from scoring)->>'drawPoints')::integer,0) end
          when (cm.first_id=b.id and cm.winner=0) or (cm.second_id=b.id and cm.winner=1)
            then case when (select policy_two from scoring) then 2
              else coalesce(((select value from scoring)->>'winPoints')::integer,2) end
          else case when (select policy_two from scoring) then 0
            else coalesce(((select value from scoring)->>'lossPoints')::integer,0) end
        end) as h2h_points,
        sum(case when cm.first_id=b.id then cm.first_points else cm.second_points end) as h2h_for,
        sum(case when cm.first_id=b.id then cm.second_points else cm.first_points end) as h2h_against
      from complete_matches cm
      join blocked other
        on other.match_points=b.match_points
       and other.points_for-other.points_against=b.points_for-b.points_against
       and other.id <> b.id
       and ((cm.first_id=b.id and cm.second_id=other.id)
         or (cm.second_id=b.id and cm.first_id=other.id))
    ) h on b.block_size=2
  ), ordered as (
    select with_h2h.*,
      case when (select policy_two from scoring) then
        jsonb_build_array(match_points, points_for-points_against,
          case when block_size=2 then h2h_points else 0 end,
          case when block_size=2 then h2h_for-h2h_against else 0 end,
          case when block_size=2 then h2h_for else 0 end,
          points_for, wins)
      else to_jsonb(array[
        coalesce(case (select tie_breakers->>0 from scoring)
          when 'matchPoints' then match_points when 'matchWins' then wins
          when 'gameDifference' then games_won-games_lost
          when 'pointDifference' then points_for-points_against when 'pointsScored' then points_for end,0),
        coalesce(case (select tie_breakers->>1 from scoring)
          when 'matchPoints' then match_points when 'matchWins' then wins
          when 'gameDifference' then games_won-games_lost
          when 'pointDifference' then points_for-points_against when 'pointsScored' then points_for end,0),
        coalesce(case (select tie_breakers->>2 from scoring)
          when 'matchPoints' then match_points when 'matchWins' then wins
          when 'gameDifference' then games_won-games_lost
          when 'pointDifference' then points_for-points_against when 'pointsScored' then points_for end,0),
        coalesce(case (select tie_breakers->>3 from scoring)
          when 'matchPoints' then match_points when 'matchWins' then wins
          when 'gameDifference' then games_won-games_lost
          when 'pointDifference' then points_for-points_against when 'pointsScored' then points_for end,0),
        coalesce(case (select tie_breakers->>4 from scoring)
          when 'matchPoints' then match_points when 'matchWins' then wins
          when 'gameDifference' then games_won-games_lost
          when 'pointDifference' then points_for-points_against when 'pointsScored' then points_for end,0)
      ]) end as rank_key
    from with_h2h
  ), ties as (
    select rank_key, jsonb_agg(id order by id collate "C") as entrant_ids
    from ordered group by rank_key having count(*)>1
  ), resolutions as (
    select rank_key, app_private.manual_tie_order(p_category,p_group,entrant_ids) as manual_order
    from ties
  ), ranked as (
    select o.*, r.manual_order, p.position
    from ordered o
    left join resolutions r using (rank_key)
    left join lateral (
      select ordinality as position
      from jsonb_array_elements_text(r.manual_order) with ordinality
      where value=o.id
    ) p on true
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'name',name,'played',played,'wins',wins,'losses',losses,'draws',draws,
    'matchPoints',match_points,'gameDifference',games_won-games_lost,
    'pointDifference',points_for-points_against,'pointsFor',points_for,
    'pointsAgainst',points_against,
    'qualified', coalesce(p_category->'playoffs'->'qualifierIds','[]'::jsonb) ? id,
    'rankKey',rank_key
  ) order by
    case when (select policy_two from scoring) then match_points
      else (rank_key->>0)::numeric end desc,
    case when (select policy_two from scoring) then points_for-points_against
      else (rank_key->>1)::numeric end desc,
    case when (select policy_two from scoring) and block_size=2 then h2h_points
      when (select policy_two from scoring) then 0 else (rank_key->>2)::numeric end desc,
    case when (select policy_two from scoring) and block_size=2 then h2h_for-h2h_against
      when (select policy_two from scoring) then 0 else (rank_key->>3)::numeric end desc,
    case when (select policy_two from scoring) and block_size=2 then h2h_for
      when (select policy_two from scoring) then points_for else (rank_key->>4)::numeric end desc,
    case when (select policy_two from scoring) then points_for else 0 end desc,
    case when (select policy_two from scoring) then wins else 0 end desc,
    position nulls last, name), '[]'::jsonb)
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
  if p_category->>'format' = 'single-league-fixed-matches' then
    if jsonb_typeof(p_category->'fixedLeague'->'generation') <> 'object'
       or p_category->'fixtures'->>'type' <> 'single-league-fixed-matches'
       or coalesce(jsonb_array_length(p_category->'fixedLeague'->'entrantIds'),0)=0 then
      return null;
    end if;
    if exists (
      select 1 from jsonb_array_elements_text(p_category->'fixedLeague'->'entrantIds') e(id)
      where (select count(*) from jsonb_each(coalesce(p_category->'matches','{}'::jsonb)) m
          where m.value->>'groupId'='league'
            and (m.value->>'t1'=e.id or m.value->>'t2'=e.id))
        <> coalesce((p_category->'fixedLeague'->'targetDegrees'->>e.id)::integer,-1)
    ) or exists (
      select 1 from jsonb_each(coalesce(p_category->'matches','{}'::jsonb)) m
      where m.value->>'groupId'='league'
        and coalesce(m.value->>'status','scheduled') in ('scheduled','in-progress','suspended')
    ) or exists (
      select 1 from jsonb_each(coalesce(p_category->'matches','{}'::jsonb)) m
      where m.value->>'groupId'='league' and m.value->>'status'='cancelled'
        and coalesce(p_category->'fixedLeague'->>'cancelledResolutionConfirmed','false') <> 'true'
    ) then
      return null;
    end if;
    standings := app_private.group_standings(p_category,null);
    top_entry := standings->0;
    second_entry := standings->1;
    if top_entry is null then return null; end if;
    if second_entry is not null and top_entry->'rankKey'=second_entry->'rankKey' then
      select jsonb_agg(value->'id') into tied_ids
        from jsonb_array_elements(standings) entries(value)
        where value->'rankKey'=top_entry->'rankKey';
      if app_private.manual_tie_order(p_category,null,tied_ids) is null then return null; end if;
    end if;
    return top_entry->>'id';
  end if;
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
      coalesce((app_private.match_outcome(m.value,p_category->'scoring')->>'complete')::boolean,false)
      or (m.value->>'status'='cancelled'
        and coalesce(p_category->>'cancelledResolutionConfirmed','false')='true')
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
  overall_standings jsonb;
begin
  for category_key, category in select key, value from jsonb_each(coalesce(p_tournament->'categories', '{}'::jsonb)) loop
    groups := '[]'::jsonb;
    for group_value in select value from jsonb_each(coalesce(category->'groups', '{}'::jsonb)) loop
      select coalesce(jsonb_agg(jsonb_build_object(
        'name', value->'name', 'played', value->'played', 'wins', value->'wins',
        'rank', ordinal, 'losses', value->'losses', 'draws', value->'draws',
        'matchPoints', value->'matchPoints', 'gameDifference', value->'gameDifference',
        'pointDifference', value->'pointDifference', 'pointsFor', value->'pointsFor',
        'pointsAgainst', value->'pointsAgainst', 'qualified', value->'qualified'
      ) order by ordinal), '[]'::jsonb) into standings_value
      from jsonb_array_elements(app_private.group_standings(category, group_value))
        with ordinality standings(value, ordinal);
      groups := groups || jsonb_build_array(jsonb_build_object(
        'name', group_value->>'name',
        'standings', standings_value
      ));
    end loop;
    overall_standings := '[]'::jsonb;
    if category->>'format'='single-league-fixed-matches' then
      select coalesce(jsonb_agg(jsonb_build_object(
        'rank', ordinal, 'name', value->'name', 'played', value->'played',
        'wins', value->'wins', 'losses', value->'losses', 'draws', value->'draws',
        'matchPoints', value->'matchPoints', 'gameDifference', value->'gameDifference',
        'pointDifference', value->'pointDifference', 'pointsFor', value->'pointsFor',
        'pointsAgainst', value->'pointsAgainst', 'qualified', value->'qualified'
      ) order by ordinal),'[]'::jsonb) into overall_standings
      from jsonb_array_elements(app_private.group_standings(category,null))
        with ordinality standings(value,ordinal);
      groups := jsonb_build_array(jsonb_build_object(
        'name','League','standings',overall_standings));
    end if;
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
      'format', coalesce(category->>'format','group-round-robin'),
      'champion', coalesce(entries->champion_id->>'name', ''),
      'standings', overall_standings,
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
  perform app_private.validate_fixed_match_store(p_store);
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
          'games', coalesce(match->'games', '[]'::jsonb), 'scoring', category->'scoring',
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
          'games', coalesce(match->'games', '[]'::jsonb), 'scoring', scoring,
          'complete', app_private.score_is_complete(match->'games', scoring),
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
