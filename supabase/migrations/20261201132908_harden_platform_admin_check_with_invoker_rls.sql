-- Restrict allowlist visibility to a user's own slot and keep the
-- permission helper SECURITY INVOKER so the table's RLS still applies.

create policy platform_admins_select_own_slot
  on private.platform_admins
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
set search_path = ''
as $function$
  select exists (
    select 1
    from private.platform_admins as admins
    where admins.user_id = (select auth.uid())
  );
$function$;

revoke all on function public.is_platform_admin()
  from public, anon;
grant execute on function public.is_platform_admin()
  to authenticated;

comment on function public.is_platform_admin() is
  'SECURITY INVOKER check. The caller can only see its own row through platform_admins RLS.';
