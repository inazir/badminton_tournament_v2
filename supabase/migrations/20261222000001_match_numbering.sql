-- Permanent tournament-wide match numbering (M1, M2, ...).
-- match_number is persisted on each match (column + JSON), unique per
-- tournament. Allocation is server-side inside save_tournament_store's
-- transaction: the tournament_state row is locked (existing behaviour) and
-- each tournament's counter row is locked FOR UPDATE, so concurrent saves
-- cannot allocate the same number and a stale client cannot renumber or
-- rewind the counter (existing match IDs keep their DB number; new matches
-- in an existing tournament ignore client-supplied numbers).
-- The counter table has no FK to tournaments because sync deletes and
-- reinserts tournament rows on every save; deleted match numbers are
-- therefore never reused.

alter table public.tournaments
  add column if not exists next_match_number integer not null default 1
  check (next_match_number >= 1);
alter table public.matches
  add column if not exists match_number integer
  check (match_number is null or match_number >= 1);
create unique index if not exists matches_tournament_match_number_key
  on public.matches (tournament_id, match_number)
  where match_number is not null;

create table if not exists app_private.tournament_match_counters (
  tournament_id text primary key,
  next_number integer not null default 1 check (next_number >= 1),
  updated_at timestamptz not null default now()
);
alter table app_private.tournament_match_counters enable row level security;
revoke all on table app_private.tournament_match_counters
  from public, anon, authenticated, service_role;

-- Backfill existing matches deterministically: category order (sortOrder if
-- present, else name), group stage before playoffs, round, group, leg, then
-- entrant names and match ID as final tie-breakers. Already-assigned numbers
-- are preserved; new numbers start above the current maximum per tournament.
with bases as (
  select tournament_id, coalesce(max(match_number), 0) as base
  from public.matches group by tournament_id
), ranked as (
  select m.tournament_id, m.category_id, m.stage, m.id,
    b.base + row_number() over (
      partition by m.tournament_id
      order by
        case when c.settings->>'sortOrder' ~ '^[0-9]+$'
          then (c.settings->>'sortOrder')::int else 999999 end,
        c.name, c.id,
        case m.stage when 'group' then 0 else 1 end,
        coalesce((m.data->>'round')::int, 1),
        coalesce(g.name, ''),
        coalesce((m.data->>'leg')::int, 1),
        coalesce(p1.name, t1.name, m.data->>'t1', ''),
        coalesce(p2.name, t2.name, m.data->>'t2', ''),
        m.id
    ) as assigned
  from public.matches m
  join public.categories c
    on c.tournament_id = m.tournament_id and c.id = m.category_id
  join bases b on b.tournament_id = m.tournament_id
  left join public.tournament_groups g
    on g.tournament_id = m.tournament_id and g.category_id = m.category_id
   and g.id = m.data->>'groupId'
  left join public.participants p1
    on p1.tournament_id = m.tournament_id and p1.category_id = m.category_id
   and p1.id = m.data->>'t1'
  left join public.teams t1
    on t1.tournament_id = m.tournament_id and t1.category_id = m.category_id
   and t1.id = m.data->>'t1'
  left join public.participants p2
    on p2.tournament_id = m.tournament_id and p2.category_id = m.category_id
   and p2.id = m.data->>'t2'
  left join public.teams t2
    on t2.tournament_id = m.tournament_id and t2.category_id = m.category_id
   and t2.id = m.data->>'t2'
  where m.match_number is null
)
update public.matches m
set match_number = r.assigned,
    data = (m.data - 'matchNumber') || jsonb_build_object('match_number', r.assigned)
from ranked r
where m.tournament_id = r.tournament_id and m.category_id = r.category_id
  and m.stage = r.stage and m.id = r.id;

insert into app_private.tournament_match_counters (tournament_id, next_number)
select t.id, greatest(coalesce(max(m.match_number), 0) + 1, t.next_match_number, 1)
from public.tournaments t
left join public.matches m on m.tournament_id = t.id
group by t.id, t.next_match_number
on conflict (tournament_id) do update
  set next_number = greatest(app_private.tournament_match_counters.next_number, excluded.next_number),
      updated_at = now();

update public.tournaments t
set next_match_number = c.next_number
from app_private.tournament_match_counters c
where c.tournament_id = t.id;

-- Atomic allocation. Called only from save_tournament_store while the
-- tournament_state row lock is held; each counter row is also locked.
create or replace function app_private.allocate_match_numbers(p_store jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  result jsonb := p_store;
  tournament_key text;
  tournament jsonb;
  entry record;
  existed boolean;
  next_num integer;
  existing_number integer;
  incoming_number integer;
  assigned integer;
  used integer[];
  match_path text[];
  match_obj jsonb;
begin
  for tournament_key, tournament in
    select key, value from jsonb_each(coalesce(p_store->'tournaments', '{}'::jsonb))
    order by key
  loop
    existed := exists (select 1 from public.tournaments t where t.id = tournament_key)
      or exists (select 1 from app_private.tournament_match_counters c
                 where c.tournament_id = tournament_key);
    insert into app_private.tournament_match_counters (tournament_id, next_number)
    values (tournament_key,
      case when tournament->>'nextMatchNumber' ~ '^[0-9]+$'
        then greatest((tournament->>'nextMatchNumber')::int, 1) else 1 end)
    on conflict (tournament_id) do nothing;
    select next_number into next_num
    from app_private.tournament_match_counters
    where tournament_id = tournament_key for update;
    used := '{}'::integer[];
    for entry in
      select category_key, category_name, stage_name, match_key, match_value
      from (
        select ck as category_key, cv->>'name' as category_name,
               'group' as stage_name, mk as match_key, mv as match_value
        from jsonb_each(coalesce(tournament->'categories', '{}'::jsonb)) as c(ck, cv)
        cross join lateral jsonb_each(coalesce(cv->'matches', '{}'::jsonb)) as m(mk, mv)
        union all
        select ck, cv->>'name', 'playoff', mk, mv
        from jsonb_each(coalesce(tournament->'categories', '{}'::jsonb)) as c(ck, cv)
        cross join lateral jsonb_each(coalesce(cv->'playoffs'->'matches', '{}'::jsonb)) as m(mk, mv)
      ) all_matches
      order by
        case when coalesce(match_value->>'match_number', match_value->>'matchNumber') ~ '^[0-9]+$'
          then (coalesce(match_value->>'match_number', match_value->>'matchNumber'))::int end
          nulls last,
        category_name, category_key,
        case stage_name when 'group' then 0 else 1 end,
        coalesce((match_value->>'round')::int, 1),
        coalesce(match_value->>'groupId', ''),
        coalesce((match_value->>'leg')::int, 1),
        match_key
    loop
      select m.match_number into existing_number
      from public.matches m
      where m.tournament_id = tournament_key
        and m.category_id = entry.category_key
        and m.stage = entry.stage_name
        and m.id = entry.match_key;
      incoming_number := case
        when coalesce(entry.match_value->>'match_number', entry.match_value->>'matchNumber') ~ '^[0-9]+$'
          then (coalesce(entry.match_value->>'match_number', entry.match_value->>'matchNumber'))::int
        end;
      if existing_number is not null then
        assigned := existing_number;
      elsif not existed and incoming_number is not null and incoming_number >= 1
            and not (incoming_number = any(used)) then
        assigned := incoming_number;
      else
        while next_num = any(used) loop next_num := next_num + 1; end loop;
        assigned := next_num;
        next_num := next_num + 1;
      end if;
      if assigned >= next_num then next_num := assigned + 1; end if;
      used := used || assigned;
      if entry.stage_name = 'group' then
        match_path := array['tournaments', tournament_key, 'categories',
          entry.category_key, 'matches', entry.match_key];
      else
        match_path := array['tournaments', tournament_key, 'categories',
          entry.category_key, 'playoffs', 'matches', entry.match_key];
      end if;
      match_obj := (result #> match_path) - 'matchNumber'
        || jsonb_build_object('match_number', assigned);
      result := jsonb_set(result, match_path, match_obj, false);
    end loop;
    update app_private.tournament_match_counters
    set next_number = next_num, updated_at = now()
    where tournament_id = tournament_key;
    result := jsonb_set(result,
      array['tournaments', tournament_key, 'nextMatchNumber'],
      to_jsonb(next_num), true);
  end loop;
  return result;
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
    insert into public.tournaments(id, name, status, pre_archive_status, start_date, end_date, description, courts, referees, next_match_number)
    values (tournament_key, tournament->>'name', tournament->>'status',
      case when tournament->>'preArchiveStatus' in ('draft', 'published', 'completed')
        then tournament->>'preArchiveStatus' end,
      coalesce(tournament->>'startDate', ''), coalesce(tournament->>'endDate', ''),
      coalesce(tournament->>'description', ''), coalesce(tournament->'courts', '{}'::jsonb), coalesce(tournament->'referees', '{}'::jsonb),
      coalesce((select next_number from app_private.tournament_match_counters c where c.tournament_id=tournament_key),
        case when tournament->>'nextMatchNumber' ~ '^[0-9]+$' then greatest((tournament->>'nextMatchNumber')::int,1) else 1 end));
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
    result := jsonb_set(result, array['tournaments', tournament_row.id], tournament_data, true);
  end loop;
  return result;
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
    'match_number', case when coalesce(p_match->>'match_number', p_match->>'matchNumber') ~ '^[0-9]+$' then (coalesce(p_match->>'match_number', p_match->>'matchNumber'))::int end,
    'match_code', case when coalesce(p_match->>'match_number', p_match->>'matchNumber') ~ '^[0-9]+$' then 'M' || coalesce(p_match->>'match_number', p_match->>'matchNumber') end,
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
    if tournament is null or tournament->>'status' = 'archived' then continue; end if;
    output_categories := '[]'::jsonb;
    for category_id, category in select key, value from jsonb_each(coalesce(tournament->'categories', '{}'::jsonb)) loop
      entries := case when category->>'type' = 'singles' then category->'participants' else category->'teams' end;
      output_matches := '[]'::jsonb;
      for match_id, match in select key, value from jsonb_each(coalesce(category->'matches', '{}'::jsonb)) loop
        name_one := coalesce(entries->(match->>'t1')->>'name', '');
        name_two := coalesce(entries->(match->>'t2')->>'name', '');
        output_matches := output_matches || jsonb_build_array(jsonb_build_object(
          'id', match_id, 'stage', 'group', 'match_number', match->'match_number', 'match_code', case when match->>'match_number' is not null then 'M' || (match->>'match_number') end,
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
          'id', match_id, 'stage', 'playoff', 'match_number', match->'match_number', 'match_code', case when match->>'match_number' is not null then 'M' || (match->>'match_number') end, 'group', '',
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


create or replace function public.save_tournament_store(p_expected_revision bigint, p_store jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare caller uuid; state public.tournament_state%rowtype; allocated_store jsonb;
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
  allocated_store := app_private.allocate_match_numbers(p_store);
  update public.tournament_state set revision = revision + 1, updated_at = now()
    where singleton;
  perform app_private.sync_tournament_entities(allocated_store);
  delete from app_private.scorer_assignments a
    where not (allocated_store->'tournaments' ? a.tournament_id);
  delete from app_private.scorer_invitations i
    where not exists (
      select 1 from unnest(i.tournament_ids) id
      where allocated_store->'tournaments' ? id
    );
  update app_private.scorer_invitations i
    set tournament_ids = array(
      select id from unnest(i.tournament_ids) id
      where allocated_store->'tournaments' ? id
    )
    where i.tournament_ids is distinct from array(
      select id from unnest(i.tournament_ids) id
      where allocated_store->'tournaments' ? id
    );
  perform app_private.refresh_published_tournaments(allocated_store);
  insert into public.tournament_events(revision, tournament_id)
    values (state.revision + 1, null);
  insert into public.tournament_events(revision, tournament_id)
    select state.revision + 1, tournament_id
    from (
      select key as tournament_id from jsonb_each(allocated_store->'tournaments')
      union
      select tournament_id from app_private.scorer_assignments
    ) changed;
  return jsonb_build_object('revision', state.revision + 1, 'store', allocated_store);
end;
$$;


-- Refresh public projections so published tournaments expose match numbers
-- immediately after backfill, without waiting for the next organizer save.
do $$
begin
  perform app_private.refresh_published_tournaments(app_private.build_tournament_store());
end;
$$;

revoke all on function app_private.allocate_match_numbers(jsonb)
  from public, anon, authenticated, service_role;
revoke all on function app_private.sync_tournament_entities(jsonb)
  from public, anon, authenticated, service_role;
revoke all on function app_private.build_tournament_store()
  from public, anon, authenticated, service_role;
revoke all on function app_private.public_match_projection(jsonb, jsonb, text)
  from public, anon, authenticated, service_role;
revoke all on function public.get_assigned_tournaments() from public, anon;
revoke all on function public.save_tournament_store(bigint, jsonb) from public, anon;
grant execute on function public.get_assigned_tournaments() to authenticated;
grant execute on function public.save_tournament_store(bigint, jsonb) to authenticated;
