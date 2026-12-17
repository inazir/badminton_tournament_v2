-- Temporary diagnostic only. Run as one script in staging; ROLLBACK removes the pg_temp function.
begin;

create or replace function pg_temp.debug_league_champion_id(p_category jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $diagnostic$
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
  missing_entrant boolean;
  corrected_missing_entrant boolean;
  entrant_keys jsonb;
  group_assignment_ids jsonb;
  entrant_assignment_matches jsonb;
  actual_unmatched_entrant_keys jsonb;
  corrected_unmatched_entrant_keys jsonb;
  standings jsonb;
  top_entry jsonb;
  second_entry jsonb;
  tied_ids jsonb;
  tie_resolution jsonb;
  champion_id text;
  condition boolean;
  bad_match_integrity boolean;
  duplicate_pairing boolean;
  incomplete_match boolean;
  reason text;
  trace jsonb := '[]'::jsonb;
begin
  select count(*) into entrant_count
  from jsonb_object_keys(coalesce(entries, '{}'::jsonb));
  condition := entrant_count = 0
    or jsonb_typeof(p_category->'groups') <> 'object'
    or p_category->'groups' = '{}'::jsonb
    or jsonb_typeof(fixtures) <> 'object'
    or jsonb_typeof(fixtures->'groups') <> 'object'
    or coalesce(fixtures->>'roundRobinType', '') not in ('single', 'double', 'partial');
  trace := trace || jsonb_build_array(jsonb_build_object(
    'branch', 'initial_guards', 'condition', condition, 'entrant_count', entrant_count,
    'groups_type', jsonb_typeof(p_category->'groups'),
    'fixtures_type', jsonb_typeof(fixtures),
    'fixture_groups_type', jsonb_typeof(fixtures->'groups'),
    'round_robin_type', fixtures->>'roundRobinType'
  ));
  if condition then
    return jsonb_build_object('reason', 'initial_guards', 'trace', trace);
  end if;

  select count(*), count(distinct e.value)
    into assigned_count, assigned_unique
    from jsonb_each(p_category->'groups') g
    cross join lateral jsonb_array_elements_text(coalesce(g.value->'entrantIds', '[]'::jsonb)) e;
  select exists (
    select key from jsonb_object_keys(entries) entrants(key)
    where not exists (
      select 1 from jsonb_each(p_category->'groups') g
      where coalesce(g.value->'entrantIds', '[]'::jsonb) ? key
    )
  ) into missing_entrant;
  select coalesce(jsonb_agg(entrant.key order by entrant.key), '[]'::jsonb)
    into entrant_keys
    from jsonb_object_keys(entries) entrant(key);
  select coalesce(jsonb_agg(jsonb_build_object(
      'group_id', g.key, 'entrant_id', e.value
    ) order by g.key, e.value), '[]'::jsonb)
    into group_assignment_ids
    from jsonb_each(p_category->'groups') g
    cross join lateral jsonb_array_elements_text(
      coalesce(g.value->'entrantIds', '[]'::jsonb)
    ) e;
  select coalesce(jsonb_agg(jsonb_build_object(
      'entrant_key', entrant.key,
      'matches_any_group_assignment', exists (
        select 1 from jsonb_each(p_category->'groups') g
        where coalesce(g.value->'entrantIds', '[]'::jsonb) ? entrant.key
      ),
      'matches_group_key_tested_by_original_predicate', exists (
        select 1 from jsonb_each(p_category->'groups') g
        where coalesce(g.value->'entrantIds', '[]'::jsonb) ? g.key
      )
    ) order by entrant.key), '[]'::jsonb)
    into entrant_assignment_matches
    from jsonb_object_keys(entries) entrant(key);
  select coalesce(jsonb_agg(entrants.key order by entrants.key), '[]'::jsonb)
    into actual_unmatched_entrant_keys
    from jsonb_object_keys(entries) entrants(key)
    where not exists (
      select 1 from jsonb_each(p_category->'groups') g
      where coalesce(g.value->'entrantIds', '[]'::jsonb) ? key
    );
  select coalesce(jsonb_agg(entrants.key order by entrants.key), '[]'::jsonb)
    into corrected_unmatched_entrant_keys
    from jsonb_object_keys(entries) entrants(key)
    where not exists (
      select 1 from jsonb_each(p_category->'groups') g
      where coalesce(g.value->'entrantIds', '[]'::jsonb) ? entrants.key
    );
  corrected_missing_entrant := jsonb_array_length(corrected_unmatched_entrant_keys) > 0;
  condition := assigned_count <> entrant_count
    or assigned_unique <> entrant_count
    or missing_entrant;
  trace := trace || jsonb_build_array(jsonb_build_object(
    'branch', 'assignment_checks', 'condition', condition,
    'assigned_count', assigned_count, 'assigned_unique', assigned_unique,
    'entrant_count', entrant_count, 'missing_entrant', missing_entrant,
    'missing_entrant_predicate', $predicate$
      exists (
        select key from jsonb_object_keys(entries) entrants(key)
        where not exists (
          select 1 from jsonb_each(p_category->'groups') g
          where coalesce(g.value->'entrantIds', '[]'::jsonb) ? key
        )
      )
    $predicate$,
    'entrant_keys', entrant_keys,
    'group_assignment_ids', group_assignment_ids,
    'entrant_assignment_matches', entrant_assignment_matches,
    'actual_unmatched_entrant_keys', actual_unmatched_entrant_keys,
    'corrected_missing_entrant', corrected_missing_entrant,
    'corrected_unmatched_entrant_keys', corrected_unmatched_entrant_keys
  ));
  if condition then
    return jsonb_build_object('reason', 'assignment_checks', 'trace', trace);
  end if;

  for group_key, group_value in
    select key, value from jsonb_each(p_category->'groups')
  loop
    fixture_group := fixtures->'groups'->group_key;
    group_format := coalesce(fixture_group->>'roundRobinType', fixtures->>'roundRobinType');
    condition := jsonb_typeof(fixture_group) <> 'object'
      or coalesce(group_format, '') not in ('single', 'double', 'partial');
    trace := trace || jsonb_build_array(jsonb_build_object(
      'branch', 'group_format', 'group', group_key, 'condition', condition,
      'fixture_group_type', jsonb_typeof(fixture_group), 'group_format', group_format
    ));
    if condition then
      return jsonb_build_object('reason', 'group_format', 'trace', trace);
    end if;

    select count(*) into entrant_count
    from jsonb_array_elements_text(coalesce(group_value->'entrantIds', '[]'::jsonb));
    select count(*) into actual_matches
    from jsonb_each(coalesce(p_category->'matches', '{}'::jsonb)) m
    where m.value->>'groupId' = group_key;

    if group_format = 'partial' then
      condition := coalesce(fixture_group->>'matchesPerTeam', '') !~ '^[0-9]+$';
      trace := trace || jsonb_build_array(jsonb_build_object(
        'branch', 'partial_matches_per_team_config', 'group', group_key,
        'condition', condition, 'matches_per_team', fixture_group->>'matchesPerTeam'
      ));
      if condition then
        return jsonb_build_object('reason', 'partial_matches_per_team_config', 'trace', trace);
      end if;

      for entrant_id in
        select value from jsonb_array_elements_text(coalesce(group_value->'entrantIds', '[]'::jsonb))
      loop
        select count(*) into expected_matches
        from jsonb_each(coalesce(p_category->'matches', '{}'::jsonb)) m
        where m.value->>'groupId' = group_key
          and (m.value->>'t1' = entrant_id or m.value->>'t2' = entrant_id);
        condition := expected_matches <> (fixture_group->>'matchesPerTeam')::integer;
        trace := trace || jsonb_build_array(jsonb_build_object(
          'branch', 'partial_schedule_count', 'group', group_key, 'entrant', entrant_id,
          'condition', condition, 'actual_matches', expected_matches,
          'expected_matches', (fixture_group->>'matchesPerTeam')::integer
        ));
        if condition then
          return jsonb_build_object('reason', 'partial_schedule_count', 'trace', trace);
        end if;
      end loop;
    else
      expected_matches := entrant_count * (entrant_count - 1) / 2
        * case when group_format = 'double' then 2 else 1 end;
      condition := actual_matches <> expected_matches;
      trace := trace || jsonb_build_array(jsonb_build_object(
        'branch', 'round_robin_schedule_count', 'group', group_key,
        'condition', condition, 'actual_matches', actual_matches,
        'expected_matches', expected_matches, 'entrant_count', entrant_count
      ));
      if condition then
        return jsonb_build_object('reason', 'round_robin_schedule_count', 'trace', trace);
      end if;
    end if;
  end loop;

  bad_match_integrity := exists (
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
  );
  duplicate_pairing := exists (
    select 1
    from jsonb_each(coalesce(p_category->'matches', '{}'::jsonb)) m
    group by m.value->>'groupId',
      least(m.value->>'t1', m.value->>'t2'),
      greatest(m.value->>'t1', m.value->>'t2'),
      case when coalesce(fixtures->'groups'->(m.value->>'groupId')->>'roundRobinType',
        fixtures->>'roundRobinType') = 'partial' then 0 else (m.value->>'leg')::integer end
    having count(*) > 1
  );
  incomplete_match := exists (
    select 1 from jsonb_each(coalesce(p_category->'matches', '{}'::jsonb)) m
    where not (
      app_private.score_is_complete(m.value->'games', p_category->'scoring')
      or (m.value->>'legacySingleGame' = 'true'
        and jsonb_array_length(coalesce(m.value->'games', '[]'::jsonb)) = 1
        and coalesce(m.value->'games'->0->>'s1', '') ~ '^[0-9]+$'
        and coalesce(m.value->'games'->0->>'s2', '') ~ '^[0-9]+$')
    )
  );
  condition := bad_match_integrity or duplicate_pairing or incomplete_match;
  trace := trace || jsonb_build_array(jsonb_build_object(
    'branch', 'match_checks', 'condition', condition,
    'match_integrity', bad_match_integrity,
    'duplicate_pairing', duplicate_pairing,
    'incomplete_match', incomplete_match
  ));
  if condition then
    reason := case
      when bad_match_integrity then 'match_integrity'
      when duplicate_pairing then 'duplicate_pairing'
      when incomplete_match then 'incomplete_score'
      else 'match_checks_null'
    end;
    return jsonb_build_object('reason', reason, 'trace', trace);
  end if;

  standings := app_private.group_standings(p_category, null);
  top_entry := standings->0;
  second_entry := standings->1;
  trace := trace || jsonb_build_array(jsonb_build_object(
    'branch', 'empty_standings', 'condition', top_entry is null,
    'standings', standings, 'top_entry', top_entry, 'second_entry', second_entry
  ));
  if top_entry is null then
    return jsonb_build_object('reason', 'empty_standings', 'trace', trace);
  end if;

  condition := second_entry is not null
    and top_entry->'rankKey' = second_entry->'rankKey';
  trace := trace || jsonb_build_array(jsonb_build_object(
    'branch', 'tie_check', 'condition', condition,
    'top_rank_key', top_entry->'rankKey', 'second_rank_key', second_entry->'rankKey'
  ));
  if condition then
    select jsonb_agg(value->'id') into tied_ids
    from jsonb_array_elements(standings) entries(value)
    where value->'rankKey' = top_entry->'rankKey';
    tie_resolution := app_private.manual_tie_order(p_category, null, tied_ids);
    trace := trace || jsonb_build_array(jsonb_build_object(
      'branch', 'tie_resolution', 'condition', tie_resolution is null,
      'tied_ids', tied_ids, 'resolution', tie_resolution
    ));
    if tie_resolution is null then
      return jsonb_build_object('reason', 'unresolved_tie', 'trace', trace);
    end if;
  end if;

  champion_id := top_entry->>'id';
  trace := trace || jsonb_build_array(jsonb_build_object(
    'branch', 'final_return', 'champion_id', champion_id
  ));
  return jsonb_build_object(
    'reason', case when champion_id is null then 'final_return_null_id' else 'champion' end,
    'champion_id', champion_id, 'trace', trace
  );
end;
$diagnostic$;

with fixture as (
  select '{"name":"Singles","type":"singles","participants":{"player-a":{"name":"Player A"},"player-b":{"name":"Player B"}},"groups":{"group-a":{"id":"group-a","name":"Group A","entrantIds":["player-a","player-b"]}},"fixtures":{"roundRobinType":"single","groups":{"group-a":{"roundRobinType":"single"}}},"scoring":{"gamePointsToWin":21,"gamesPerMatch":1,"winningMargin":2,"maxPoints":30,"winPoints":2,"lossPoints":0,"drawPoints":0,"tieBreakers":["matchPoints","matchWins","gameDifference","pointDifference","pointsScored"]},"matches":{"match-a":{"id":"match-a","groupId":"group-a","t1":"player-a","t2":"player-b","round":1,"leg":1,"games":[{"s1":"21","s2":"5"}]}},"playoffs":{"matches":{}}}'::jsonb as category
), projection as (
  select category,
    app_private.group_standings(category, null) as standings,
    app_private.league_champion_id(category) as actual_league_champion_id,
    app_private.public_category_champion_id(category) as actual_public_champion_id,
    pg_temp.debug_league_champion_id(category) as diagnostic,
    app_private.safe_public_projection(jsonb_build_object(
      'id', 'league', 'name', 'League',
      'categories', jsonb_build_object('category-a', category)
    )) as public_projection
  from fixture
)
select standings,
  actual_league_champion_id,
  actual_public_champion_id,
  diagnostic,
  public_projection->'categories'->0 as projected_category
from projection;

rollback;
