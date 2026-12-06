-- Original KAEL two-slot platform administrator allowlist.
-- Each slot is a single row: slot 1 and slot 2 are the only allowed slots.
-- A slot is vacant until its user_id is inserted by a trusted administrator.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table private.platform_admins (
  slot smallint primary key
    check (slot in (1, 2)),
  user_id uuid not null unique
    references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table private.platform_admins enable row level security;

revoke all on table private.platform_admins
  from public, anon, authenticated;
grant select on table private.platform_admins to authenticated;

comment on table private.platform_admins is
  'KAEL platform administrator allowlist. Only slot 1 and slot 2 exist; users can read only their own membership row.';
