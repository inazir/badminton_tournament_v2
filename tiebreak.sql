-- Configurable policy-v2 tie-breakers.
--
-- Match points stay fixed first; rally-point difference, head-to-head,
-- total rally points and wins may follow in any order (24 permutations).
-- tournament.tieBreakers is an optional tournament default (absent means
-- the universal default order); each policy-v2 category stores its
-- effective order in scoring.tieBreakers with scoring.tieBreakerSource
-- 'tournament' (follows the default; a missing source means the same and
-- is preserved) or 'category' (its own order). Legacy policy-v1 scoring
-- is unchanged.
--
-- Ranking splits tied blocks criterion by criterion in both the app and
-- group_standings below: head-to-head (aggregated match points, rally
-- difference, rally points over the meetings) applies only when the block
-- reaching its step has exactly two entrants. This also fixes the old
-- app bug where A/C in A>B 21-19, B>C 21-19, C>A 25-23 were separated by
-- head-to-head after total rally points had shrunk the block to two,
-- instead of remaining a manual tie.
--
-- Based on the latest definitions: validate_fixed_match_store from
-- 20261221000000_stage_scoring.sql, tie_resolution_signature and
-- group_standings from 20261217000000_fixed_match_league.sql, and
-- sync_tournament_entities / build_tournament_store from
-- 20261222000001_match_numbering.sql. Scorer projections carry match
-- scoring only (no standings), and the public projection reuses
-- group_standings without exposing the order or its source.

create or replace function app_private.valid_tie_breaker_order(p_order jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_typeof(p_order) = 'array'
    and jsonb_array_length(p_order) = 5
    and p_order->>0 = 'matchPoints'
    and (select count(distinct value) = 4
           and bool_and(value in
             ('pointDifference','headToHead','pointsScored','matchWins'))
         from jsonb_array_elements_text(p_order) with ordinality e(value, ordinality)
         where ordinality > 1),
    false)
$$;

-- One criterion's contribution to the lexicographic rank key.
-- Head-to-head expands to (match points, rally difference, rally points)
-- aggregated over the meetings, but only for a two-entrant block at its
-- step; otherwise it contributes zeros and the next criterion decides.
create or replace function app_private.tie_breaker_components(
  p_criterion text,
  p_point_difference numeric,
  p_points_scored numeric,
  p_match_wins numeric,
  p_block_size bigint,
  p_h2h_points numeric,
  p_h2h_for numeric,
  p_h2h_against numeric
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case p_criterion
    when 'headToHead' then jsonb_build_array(
      case when p_block_size = 2 then coalesce(p_h2h_points, 0) else 0 end,
      case when p_block_size = 2
           then coalesce(p_h2h_for, 0) - coalesce(p_h2h_against, 0) else 0 end,
      case when p_block_size = 2 then coalesce(p_h2h_for, 0) else 0 end)
    when 'pointDifference' then jsonb_build_array(p_point_difference)
    when 'pointsScored' then jsonb_build_array(p_points_scored)
    when 'matchWins' then jsonb_build_array(p_match_wins)
    else jsonb_build_array(0)
  end
$$;

alter table public.tournaments
  add column if not exists tie_breakers jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'tournaments_tie_breakers_valid'
      and conrelid = 'public.tournaments'::regclass
  ) then
    alter table public.tournaments
      add constraint tournaments_tie_breakers_valid
      check (tie_breakers is null
        or app_private.valid_tie_breaker_order(tie_breakers));
  end if;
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
    if tournament ? 'tieBreakers'
       and tournament->'tieBreakers' is not null
       and tournament->'tieBreakers' <> 'null'::jsonb
       and not app_private.valid_tie_breaker_order(tournament->'tieBreakers') then
      raise exception 'Invalid tournament tie-breaker order.' using errcode='22023';
    end if;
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
      if category->'scoring' ? 'tieBreakerSource'
         and coalesce(category->'scoring'->>'tieBreakerSource','')
           not in ('tournament','category') then
        raise exception 'Invalid tie-breaker source.' using errcode='22023';
      end if;
      if category->'playoffs'->'scoring' ? 'tieBreakerSource'
         and coalesce(category->'playoffs'->'scoring'->>'tieBreakerSource','')
           not in ('tournament','category') then
        raise exception 'Invalid tie-breaker source.' using errcode='22023';
      end if;
      if category->'playoffs'->'scoring'->>'policyVersion' = '2'
         and category->'playoffs'->'scoring' ? 'tieBreakers'
         and not app_private.valid_tie_breaker_order(
           category->'playoffs'->'scoring'->'tieBreakers') then
        raise exception 'Invalid scoring policy version 2.' using errcode='22023';
      end if;
      if category->'scoring'->>'policyVersion' = '2' then
        -- Match points fixed first, then any permutation of the four
        -- criteria; the category list is its effective order.
        if coalesce(category->'scoring'->>'winPoints','') <> '2'
           or coalesce(category->'scoring'->>'drawPoints','') <> '1'
           or coalesce(category->'scoring'->>'lossPoints','') <> '0'
           or not app_private.valid_tie_breaker_order(
             category->'scoring'->'tieBreakers') then
          raise exception 'Invalid scoring policy version 2.' using errcode='22023';
        end if;
        -- Following the tournament default (source 'tournament' or missing)
        -- means the effective order equals that default, or the universal
        -- default when the tournament has not saved one.
        if coalesce(category->'scoring'->>'tieBreakerSource','tournament') = 'tournament'
           and category->'scoring'->'tieBreakers' is distinct from coalesce(
             case when tournament->'tieBreakers' is not null
                    and tournament->'tieBreakers' <> 'null'::jsonb
                  then tournament->'tieBreakers' end,
             '["matchPoints","pointDifference","headToHead","pointsScored","matchWins"]'::jsonb) then
          raise exception 'Category follows the tournament tie-breaker default but its effective order differs.'
            using errcode='22023';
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

create or replace function app_private.tie_resolution_signature(p_category jsonb, p_group jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  entrant_ids jsonb;
  order_value jsonb;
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
  -- Only a non-default order enters the fingerprint, matching the app:
  -- resolutions saved under the default order stay valid.
  order_value := case
    when coalesce(p_category->'scoring'->>'policyVersion','1') = '2'
     and app_private.valid_tie_breaker_order(p_category->'scoring'->'tieBreakers')
     and p_category->'scoring'->'tieBreakers' <>
       '["matchPoints","pointDifference","headToHead","pointsScored","matchWins"]'::jsonb
    then p_category->'scoring'->'tieBreakers' end;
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
  ) || case when order_value is not null
       then jsonb_build_object('tieBreakers', order_value)
       else '{}'::jsonb end;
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
        '["matchPoints","matchWins","gameDifference","pointDifference","pointsScored"]'::jsonb) as tie_breakers,
      -- Effective policy-v2 order: match points fixed first, then the
      -- category's permutation of the four criteria.
      case when coalesce(p_category->'scoring'->>'policyVersion','1') = '2'
            and app_private.valid_tie_breaker_order(p_category->'scoring'->'tieBreakers')
           then p_category->'scoring'->'tieBreakers'
           else '["matchPoints","pointDifference","headToHead","pointsScored","matchWins"]'::jsonb
      end as v2_order
  ), positions as (
    select
      (select ordinality from jsonb_array_elements_text((select v2_order from scoring))
        with ordinality e(value, ordinality) where value = 'headToHead') as head_to_head,
      (select ordinality from jsonb_array_elements_text((select v2_order from scoring))
        with ordinality e(value, ordinality) where value = 'pointDifference') as point_difference,
      (select ordinality from jsonb_array_elements_text((select v2_order from scoring))
        with ordinality e(value, ordinality) where value = 'pointsScored') as points_scored,
      (select ordinality from jsonb_array_elements_text((select v2_order from scoring))
        with ordinality e(value, ordinality) where value = 'matchWins') as match_wins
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
    -- The block that reaches the head-to-head step: entrants tied on match
    -- points and on every criterion ordered before head-to-head. Criteria
    -- after head-to-head do not shrink this block, so a pair separated
    -- later never goes back to head-to-head (same rule as the app).
    select totals.*,
      jsonb_build_array(match_points,
        case when (select point_difference from positions)
                  < (select head_to_head from positions)
             then points_for-points_against end,
        case when (select points_scored from positions)
                  < (select head_to_head from positions)
             then points_for end,
        case when (select match_wins from positions)
                  < (select head_to_head from positions)
             then wins end) as h2h_block_key
    from totals
  ), block_sizes as (
    select blocked.*,
      count(*) over (partition by h2h_block_key) as block_size
    from blocked
  ), with_h2h as (
    select b.*,
      coalesce(h.h2h_points,0) as h2h_points,
      coalesce(h.h2h_for,0) as h2h_for,
      coalesce(h.h2h_against,0) as h2h_against
    from block_sizes b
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
      join block_sizes other
        on other.h2h_block_key = b.h2h_block_key
       and other.id <> b.id
       and ((cm.first_id=b.id and cm.second_id=other.id)
         or (cm.second_id=b.id and cm.first_id=other.id))
    ) h on b.block_size=2
  ), ordered as (
    select with_h2h.*,
      case when (select policy_two from scoring) then
        -- Lexicographic key in the effective order. Head-to-head expands
        -- to its three aggregated values only for a two-entrant block at
        -- its step, and to zeros otherwise, which is exactly the app's
        -- criterion-by-criterion block splitting.
        jsonb_build_array(match_points)
        || app_private.tie_breaker_components((select v2_order->>1 from scoring),
             points_for-points_against, points_for, wins, block_size,
             h2h_points, h2h_for, h2h_against)
        || app_private.tie_breaker_components((select v2_order->>2 from scoring),
             points_for-points_against, points_for, wins, block_size,
             h2h_points, h2h_for, h2h_against)
        || app_private.tie_breaker_components((select v2_order->>3 from scoring),
             points_for-points_against, points_for, wins, block_size,
             h2h_points, h2h_for, h2h_against)
        || app_private.tie_breaker_components((select v2_order->>4 from scoring),
             points_for-points_against, points_for, wins, block_size,
             h2h_points, h2h_for, h2h_against)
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
    (rank_key->>0)::numeric desc,
    (rank_key->>1)::numeric desc,
    (rank_key->>2)::numeric desc,
    (rank_key->>3)::numeric desc,
    (rank_key->>4)::numeric desc,
    (rank_key->>5)::numeric desc,
    (rank_key->>6)::numeric desc,
    position nulls last, name), '[]'::jsonb)
  from ranked;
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
    insert into public.tournaments(id, name, status, pre_archive_status, start_date, end_date, description, courts, referees, next_match_number, tie_breakers)
    values (tournament_key, tournament->>'name', tournament->>'status',
      case when tournament->>'preArchiveStatus' in ('draft', 'published', 'completed')
        then tournament->>'preArchiveStatus' end,
      coalesce(tournament->>'startDate', ''), coalesce(tournament->>'endDate', ''),
      coalesce(tournament->>'description', ''), coalesce(tournament->'courts', '{}'::jsonb), coalesce(tournament->'referees', '{}'::jsonb),
      coalesce((select next_number from app_private.tournament_match_counters c where c.tournament_id=tournament_key),
        case when tournament->>'nextMatchNumber' ~ '^[0-9]+$' then greatest((tournament->>'nextMatchNumber')::int,1) else 1 end),
      case when tournament->'tieBreakers' is not null
             and tournament->'tieBreakers' <> 'null'::jsonb
           then tournament->'tieBreakers' end);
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
    result := jsonb_set(result, array['tournaments', tournament_row.id], tournament_data, true);
  end loop;
  return result;
end;
$$;

-- Refresh public projections so published standings use the corrected
-- ranking immediately, without waiting for the next organizer save.
do $$
begin
  perform app_private.refresh_published_tournaments(app_private.build_tournament_store());
end;
$$;

revoke all on function app_private.valid_tie_breaker_order(jsonb)
  from public, anon, authenticated, service_role;
revoke all on function app_private.tie_breaker_components(
  text, numeric, numeric, numeric, bigint, numeric, numeric, numeric)
  from public, anon, authenticated, service_role;
revoke all on function app_private.validate_fixed_match_store(jsonb)
  from public, anon, authenticated, service_role;
revoke all on function app_private.tie_resolution_signature(jsonb, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function app_private.group_standings(jsonb, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function app_private.sync_tournament_entities(jsonb)
  from public, anon, authenticated, service_role;
revoke all on function app_private.build_tournament_store()
  from public, anon, authenticated, service_role;
