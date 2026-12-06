-- KAEL platform-admin allowlist.
-- Exactly two reserved slots are created. Both remain empty until the owner
-- approves the two identities and their Supabase Auth user UUIDs.
-- Ordinary users cannot read or modify this table.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated, service_role;

create table if not exists private.kael_platform_admin_slots (
  slot smallint primary key check (slot in (1, 2)),
  user_id uuid unique references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

insert into private.kael_platform_admin_slots (slot)
values (1), (2)
on conflict (slot) do nothing;

alter table private.kael_platform_admin_slots enable row level security;

revoke all on table private.kael_platform_admin_slots
  from public, anon, authenticated, service_role;

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select
    auth.uid() is not null
    and exists (
      select 1
      from private.kael_platform_admin_slots as slots
      where slots.user_id = auth.uid()
    );
$function$;

revoke all on function public.is_platform_admin()
  from public, anon, authenticated, service_role;

grant execute on function public.is_platform_admin() to authenticated;

comment on table private.kael_platform_admin_slots is
  'Two fixed KAEL platform-admin slots. UUIDs are populated only after owner approval.';
comment on function public.is_platform_admin() is
  'Returns true only when the caller JWT UUID matches one of the two private administrator slots.';
