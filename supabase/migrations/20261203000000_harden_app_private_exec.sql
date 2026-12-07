begin;

revoke all on schema app_private from public, anon, authenticated, service_role;
revoke execute on all functions in schema app_private
  from public, anon, authenticated, service_role;

-- Schema-specific defaults cannot revoke the global PUBLIC function default.
alter default privileges for role postgres
  revoke execute on functions from public, anon, authenticated, service_role;

-- Future public RPCs must receive explicit grants; existing RPC grants stay unchanged.

commit;
