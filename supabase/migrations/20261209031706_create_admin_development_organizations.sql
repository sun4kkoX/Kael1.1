-- Internal development workspace provisioning for the fixed platform-admin allowlist.
-- This does not create a commercial plan, subscription, or customer free tier.

create table private.kael_development_organizations (
  admin_user_id uuid primary key
    references auth.users(id) on delete restrict,
  organization_id uuid not null unique
    references public.organizations(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);

alter table private.kael_development_organizations enable row level security;

revoke all on table private.kael_development_organizations
  from public, anon, authenticated, service_role;

comment on table private.kael_development_organizations is
  'Internal one-per-platform-admin development workspaces. This registry is not a customer plan or entitlement and has no direct Data API grants.';

create or replace function public.create_kael_free_development_organization_for_admin(
  p_account_id uuid,
  p_name text,
  p_slug text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_name text := pg_catalog.btrim(coalesce(p_name, ''));
  v_slug text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_slug, '')));
  v_organization_id uuid;
begin
  if p_account_id is null
     or not exists (
       select 1
       from auth.users as account
       where account.id = p_account_id
         and coalesce(account.is_anonymous, false) = false
     )
     or not exists (
       select 1
       from private.platform_admins as admin
       where admin.user_id = p_account_id
     ) then
    raise exception using errcode = '42501',
      message = 'KAEL_DEVELOPMENT_ADMIN_REQUIRED';
  end if;

  if pg_catalog.char_length(v_name) not between 2 and 120
     or pg_catalog.char_length(v_slug) not between 3 and 63
     or v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
    raise exception using errcode = '22023',
      message = 'Invalid KAEL development organization input.';
  end if;

  -- Serialize attempts for this allowlisted administrator.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_account_id::text, 0)
  );

  if exists (
    select 1
    from private.kael_development_organizations as existing
    where existing.admin_user_id = p_account_id
  ) then
    raise exception using errcode = 'P0001',
      message = 'KAEL_DEVELOPMENT_ORGANIZATION_ALREADY_EXISTS';
  end if;

  insert into public.organizations (name, slug, created_by)
  values (v_name, v_slug, p_account_id)
  returning id into v_organization_id;

  insert into public.organization_memberships (
    organization_id,
    user_id,
    member_role,
    status,
    invited_by,
    accepted_at
  )
  values (
    v_organization_id,
    p_account_id,
    'owner',
    'active',
    p_account_id,
    clock_timestamp()
  );

  insert into private.kael_development_organizations (
    admin_user_id,
    organization_id
  )
  values (
    p_account_id,
    v_organization_id
  );

  return v_organization_id;
end;
$function$;

revoke all on function public.create_kael_free_development_organization_for_admin(uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_kael_free_development_organization_for_admin(uuid, text, text)
  to service_role;

comment on function public.create_kael_free_development_organization_for_admin(uuid, text, text) is
  'Trusted-server-only internal workspace provisioning. Requires membership in the private two-slot platform-admin allowlist and enforces one development organization per admin. Does not assign a commercial entitlement.';
