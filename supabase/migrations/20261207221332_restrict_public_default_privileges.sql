-- Future public tables must not grant disruptive or schema-shaping
-- privileges to API roles by default. Application permissions must be
-- granted explicitly by each reviewed migration.
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger, maintain
  on tables
  from anon, authenticated, service_role;

-- Future sequences and functions currently have only owner defaults in the
-- remote baseline. Keep this migration narrowly scoped to the confirmed ACL.
