-- Re-apply scorer-request review status mapping for production.
--
-- Root cause (23 Dec 2026): production still ran the original
-- review_scorer_request from 20260120000000_initial.sql, which stored the
-- client action ("approve"/"reject") directly into
-- app_private.scorer_requests.status. That column only permits
-- "pending"/"approved"/"rejected", so approving (or rejecting) a scorer
-- request violated scorer_requests_status_check. The corrected function in
-- 20261216000000_fix_scorer_request_review.sql reached staging but was never
-- applied to production (production migrations were applied manually via the
-- SQL Editor and that one was missed). Re-applying the same corrected
-- function under a new migration timestamp is idempotent on staging and
-- fixes production.

create or replace function public.review_scorer_request(
  p_action text,
  p_user_id uuid,
  p_tournament_ids text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid;
  request_email text;
  reviewed_status text;
  distinct_tournament_ids text[];
begin
  caller := app_private.require_manager();

  reviewed_status := case p_action
    when 'approve' then 'approved'
    when 'reject' then 'rejected'
    else null
  end;
  if reviewed_status is null then
    raise exception 'Invalid scorer request action.' using errcode = '22023';
  end if;

  insert into public.tournament_state(singleton) values (true) on conflict do nothing;
  perform 1 from public.tournament_state where singleton for update;

  select email into request_email
  from app_private.scorer_requests
  where user_id = p_user_id and status = 'pending'
  for update;
  if not found then
    raise exception 'Access request was not found.' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(request_email, 0));

  if p_action = 'approve' then
    select array_agg(distinct tournament_id)
    into distinct_tournament_ids
    from unnest(coalesce(p_tournament_ids, array[]::text[])) as tournament_id;

    if coalesce(cardinality(distinct_tournament_ids), 0) < 1
       or cardinality(distinct_tournament_ids) > 100 then
      raise exception 'Choose between 1 and 100 tournaments.' using errcode = '22023';
    end if;

    if exists (
      select 1
      from unnest(distinct_tournament_ids) as tournament_id
      where tournament_id is null
         or not exists (
           select 1 from public.tournaments t where t.id = tournament_id
         )
    ) then
      raise exception 'Choose existing tournaments only.' using errcode = '22023';
    end if;

    insert into app_private.user_roles(user_id, role)
    values (p_user_id, 'scorer')
    on conflict (user_id) do update set role = 'scorer'
    where app_private.user_roles.role = 'scorer';

    if not exists (
      select 1 from app_private.user_roles
      where user_id = p_user_id and role = 'scorer'
    ) then
      raise exception 'This account already has organizer access.' using errcode = '23505';
    end if;

    delete from app_private.scorer_assignments where user_id = p_user_id;
    insert into app_private.scorer_assignments(user_id, tournament_id, assigned_by)
    select p_user_id, tournament_id, caller
    from unnest(distinct_tournament_ids) as tournament_id;
  end if;

  update app_private.scorer_requests
  set status = reviewed_status,
      reviewed_by = caller,
      reviewed_at = now()
  where user_id = p_user_id;

  return jsonb_build_object('reviewed', true, 'status', reviewed_status);
end;
$$;

revoke all on function public.review_scorer_request(text, uuid, text[])
  from public, anon;
grant execute on function public.review_scorer_request(text, uuid, text[])
  to authenticated;
