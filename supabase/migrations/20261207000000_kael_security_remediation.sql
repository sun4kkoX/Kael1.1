-- Converge platform-admin authorization to the remote security baseline
-- and register the exact legal draft versions used by the signup UI.
-- This migration is additive: previously applied migration files remain immutable.

alter table private.platform_admins force row level security;

revoke all on table private.platform_admins
  from public, anon, service_role;
grant select on table private.platform_admins to authenticated;
grant usage on schema private to authenticated;

drop policy if exists platform_admins_select_own_slot
  on private.platform_admins;
create policy platform_admins_select_own_slot
  on private.platform_admins
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $function$
  select exists (
    select 1
    from private.platform_admins as admins
    where admins.user_id = (select auth.uid())
  );
$function$;

revoke all on function public.is_platform_admin()
  from public, anon, service_role;
grant execute on function public.is_platform_admin()
  to authenticated;

comment on function public.is_platform_admin() is
  'SECURITY INVOKER check. RLS permits an authenticated caller to read only its own administrator slot.';

-- The registration trigger accepts only document versions present in this
-- registry. Keep these records as drafts until legal review and publication.
insert into private.legal_document_versions
  (document_type, version, status)
values
  ('terms', '0.2-draft-2026-12-06', 'draft'),
  ('privacy', '0.2-draft-2026-12-06', 'draft')
on conflict (document_type, version) do nothing;

comment on table private.legal_document_versions is
  'Internal registry of KAEL legal-document versions. Draft versions are not publishable.';
