-- Add real player names (names only) to public projection + scorer RPC
-- so the Player filter works there. No email/referee/private fields.

-- Player names (names only) for public/scorer player filter.
-- No emails, referee data or other participant fields are exposed.
create or replace function app_private.entrant_player_names(p_category jsonb, p_entrant_id text)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare ids jsonb; result jsonb := '[]'::jsonb; pid text; pname text;
begin
  if p_category->>'type' = 'singles' then ids := jsonb_build_array(p_entrant_id);
  else ids := coalesce(p_category->'teams'->p_entrant_id->'playerIds', '[]'::jsonb); end if;
  for pid in select value from jsonb_array_elements_text(ids) loop
    pname := p_category->'participants'->pid->>'name';
    if pname is not null and pname <> '' then result := result || jsonb_build_array(pname); end if;
  end loop;
  return result;
end;
$$;
revoke all on function app_private.entrant_player_names(jsonb, text) from public, anon, authenticated, service_role;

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
    'players', app_private.entrant_player_names(p_category, first_id) || app_private.entrant_player_names(p_category, second_id),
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
          'players', app_private.entrant_player_names(category, match->>'t1') || app_private.entrant_player_names(category, match->>'t2'),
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
          'players', app_private.entrant_player_names(category, first_id) || app_private.entrant_player_names(category, second_id),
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

revoke all on function app_private.public_match_projection(jsonb, jsonb, text) from public, anon, authenticated, service_role;
revoke all on function public.get_assigned_tournaments() from public, anon;
grant execute on function public.get_assigned_tournaments() to authenticated;

-- Refresh public projections so existing published tournaments gain players.
do $$ begin
  perform app_private.refresh_published_tournaments(app_private.build_tournament_store());
end; $$;
