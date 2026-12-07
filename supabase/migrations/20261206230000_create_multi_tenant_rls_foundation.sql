-- KAEL multi-tenant foundation.
-- Tenant data must always be scoped by organization_id and active membership.
-- Platform administrators do not bypass tenant isolation.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint organizations_name_valid
    check (name = btrim(name) and char_length(name) between 2 and 120),
  constraint organizations_slug_valid
    check (
      slug = lower(slug)
      and char_length(slug) between 3 and 63
      and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    )
);

create table public.organization_memberships (
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  user_id uuid not null
    references auth.users(id) on delete restrict,
  member_role text not null
    check (member_role in ('owner', 'admin', 'manager', 'member')),
  status text not null default 'invited'
    check (status in ('invited', 'active', 'suspended')),
  invited_by uuid
    references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  primary key (organization_id, user_id),
  constraint organization_memberships_owner_active
    check (member_role <> 'owner' or status = 'active')
);

create index organization_memberships_user_status_idx
  on public.organization_memberships (user_id, status, organization_id);

create index organization_memberships_org_status_role_idx
  on public.organization_memberships (organization_id, status, member_role);

-- Exactly one active owner row per organization; ownership transfer needs
-- a dedicated operation and is deliberately not exposed to ordinary clients.
create unique index organization_memberships_one_owner_per_org_idx
  on public.organization_memberships (organization_id)
  where member_role = 'owner';

alter table public.organizations enable row level security;
alter table public.organization_memberships enable row level security;

revoke all on table public.organizations
  from public, anon, authenticated, service_role;
revoke all on table public.organization_memberships
  from public, anon, authenticated, service_role;

grant select on table public.organizations to authenticated;
grant update (name, slug) on table public.organizations to authenticated;
grant select on table public.organization_memberships to authenticated;

comment on table public.organizations is
  'KAEL customer organizations. All tenant-owned business tables must reference organizations.id and enforce tenant RLS.';
comment on table public.organization_memberships is
  'Membership and role assignments scoped to one organization. No direct client INSERT, UPDATE, or DELETE privileges.';
comment on column public.organization_memberships.member_role is
  'Tenant-scoped role. Never derive authorization from user-editable user_metadata.';
comment on column public.organization_memberships.status is
  'Only active memberships grant tenant access. Invited and suspended memberships do not.';

create or replace function private.has_org_role(
  p_organization_id uuid,
  p_allowed_roles text[] default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select
    auth.uid() is not null
    and lower(coalesce(auth.jwt() ->> 'is_anonymous', 'false')) <> 'true'
    and exists (
      select 1
      from public.organization_memberships as membership
      where membership.organization_id = p_organization_id
        and membership.user_id = (select auth.uid())
        and membership.status = 'active'
        and (
          p_allowed_roles is null
          or membership.member_role = any (p_allowed_roles)
        )
    );
$function$;

revoke all on function private.has_org_role(uuid, text[])
  from public, anon, authenticated, service_role;
grant execute on function private.has_org_role(uuid, text[])
  to authenticated;

create policy organizations_select_members_and_invitees
  on public.organizations
  for select
  to authenticated
  using (
    private.has_org_role(id, null)
    or exists (
      select 1
      from public.organization_memberships as invitation
      where invitation.organization_id = organizations.id
        and invitation.user_id = (select auth.uid())
        and invitation.status = 'invited'
    )
  );

create policy organizations_update_owner_admin
  on public.organizations
  for update
  to authenticated
  using (
    private.has_org_role(id, array['owner', 'admin']::text[])
  )
  with check (
    private.has_org_role(id, array['owner', 'admin']::text[])
  );

create policy organization_memberships_select_self_or_manager
  on public.organization_memberships
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or private.has_org_role(
      organization_id,
      array['owner', 'admin', 'manager']::text[]
    )
  );

create or replace function public.create_organization(
  p_name text,
  p_slug text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_organization_id uuid;
begin
  if v_user_id is null
     or coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'true' then
    raise exception using errcode = '42501',
      message = 'Authenticated account required.';
  end if;

  if char_length(v_name) not between 2 and 120 then
    raise exception using errcode = '22023',
      message = 'Organization name must contain 2 to 120 characters.';
  end if;

  if char_length(v_slug) not between 3 and 63
     or v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
    raise exception using errcode = '22023',
      message = 'Organization slug is invalid.';
  end if;

  insert into public.organizations (name, slug, created_by)
  values (v_name, v_slug, v_user_id)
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
    v_user_id,
    'owner',
    'active',
    v_user_id,
    clock_timestamp()
  );

  return v_organization_id;
exception
  when unique_violation then
    raise exception using errcode = '23505',
      message = 'Organization slug is already in use.';
end;
$function$;

revoke all on function public.create_organization(text, text)
  from public, anon, authenticated, service_role;

comment on function public.create_organization(text, text) is
  'Tenant creation is disabled for client roles until server-side quota and abuse controls are implemented and tested.';

create or replace function public.invite_organization_member(
  p_organization_id uuid,
  p_user_id uuid,
  p_member_role text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor_id uuid := auth.uid();
  v_is_owner boolean;
  v_is_admin boolean;
  v_is_manager boolean;
begin
  if v_actor_id is null
     or coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'true' then
    raise exception using errcode = '42501',
      message = 'Authenticated account required.';
  end if;

  if p_user_id is null or p_user_id = v_actor_id then
    raise exception using errcode = '22023',
      message = 'Choose another registered user to invite.';
  end if;

  if p_member_role is null
     or p_member_role not in ('admin', 'manager', 'member') then
    raise exception using errcode = '22023',
      message = 'Requested organization role is invalid.';
  end if;

  v_is_owner := private.has_org_role(
    p_organization_id, array['owner']::text[]
  );
  v_is_admin := private.has_org_role(
    p_organization_id, array['admin']::text[]
  );
  v_is_manager := private.has_org_role(
    p_organization_id, array['manager']::text[]
  );

  if p_member_role = 'admin' and not v_is_owner then
    raise exception using errcode = '42501',
      message = 'Only an organization owner can invite an admin.';
  elsif p_member_role = 'manager' and not (v_is_owner or v_is_admin) then
    raise exception using errcode = '42501',
      message = 'Only an owner or admin can invite a manager.';
  elsif p_member_role = 'member'
        and not (v_is_owner or v_is_admin or v_is_manager) then
    raise exception using errcode = '42501',
      message = 'Insufficient organization permissions.';
  end if;

  insert into public.organization_memberships (
    organization_id,
    user_id,
    member_role,
    status,
    invited_by
  )
  values (
    p_organization_id,
    p_user_id,
    p_member_role,
    'invited',
    v_actor_id
  );
end;
$function$;

revoke all on function public.invite_organization_member(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.invite_organization_member(uuid, uuid, text)
  to authenticated;

create or replace function public.accept_organization_invitation(
  p_organization_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_rows integer;
begin
  if v_user_id is null
     or coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'true' then
    raise exception using errcode = '42501',
      message = 'Authenticated account required.';
  end if;

  update public.organization_memberships
  set status = 'active',
      accepted_at = clock_timestamp()
  where organization_id = p_organization_id
    and user_id = v_user_id
    and status = 'invited';

  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception using errcode = 'P0002',
      message = 'No pending invitation exists for this account.';
  end if;
end;
$function$;

revoke all on function public.accept_organization_invitation(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.accept_organization_invitation(uuid)
  to authenticated;

create or replace function public.remove_organization_member(
  p_organization_id uuid,
  p_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor_id uuid := auth.uid();
  v_target_role text;
  v_is_owner boolean;
  v_is_admin boolean;
  v_is_manager boolean;
begin
  if v_actor_id is null
     or lower(coalesce(auth.jwt() ->> 'is_anonymous', 'false')) = 'true' then
    raise exception using errcode = '42501',
      message = 'Authenticated account required.';
  end if;

  if p_user_id is null then
    raise exception using errcode = '22023',
      message = 'A target user is required.';
  end if;

  -- Self-removal may inspect only the caller's own membership.
  if p_user_id = v_actor_id then
    select membership.member_role
      into v_target_role
    from public.organization_memberships as membership
    where membership.organization_id = p_organization_id
      and membership.user_id = v_actor_id;

    if not found then
      raise exception using errcode = 'P0002',
        message = 'Organization membership not found.';
    end if;

    if v_target_role = 'owner' then
      raise exception using errcode = '42501',
        message = 'Organization ownership cannot be removed by this operation.';
    end if;
  else
    -- Authorize the caller before looking up another user's membership.
    -- This prevents non-members from probing whether a target exists.
    v_is_owner := private.has_org_role(
      p_organization_id, array['owner']::text[]
    );
    v_is_admin := private.has_org_role(
      p_organization_id, array['admin']::text[]
    );
    v_is_manager := private.has_org_role(
      p_organization_id, array['manager']::text[]
    );

    if not (v_is_owner or v_is_admin or v_is_manager) then
      raise exception using errcode = '42501',
        message = 'Insufficient organization permissions.';
    end if;

    select membership.member_role
      into v_target_role
    from public.organization_memberships as membership
    where membership.organization_id = p_organization_id
      and membership.user_id = p_user_id
      and membership.status in ('active', 'invited', 'suspended');

    if not found then
      raise exception using errcode = 'P0002',
        message = 'Organization membership not found.';
    end if;

    if v_target_role = 'owner' then
      raise exception using errcode = '42501',
        message = 'Organization ownership cannot be removed by this operation.';
    end if;

    if not (
      v_is_owner
      or (v_target_role in ('manager', 'member') and v_is_admin)
      or (v_target_role = 'member' and v_is_manager)
    ) then
      raise exception using errcode = '42501',
        message = 'Insufficient organization permissions.';
    end if;
  end if;

  delete from public.organization_memberships
  where organization_id = p_organization_id
    and user_id = p_user_id
    and member_role <> 'owner';
end;
$function$;

revoke all on function public.remove_organization_member(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.remove_organization_member(uuid, uuid)
  to authenticated;

comment on function private.has_org_role(uuid, text[]) is
  'Narrow membership lookup for RLS policies. Requires auth.uid(), active membership, fixed search_path, and restricted EXECUTE.';
comment on function public.create_organization(text, text) is
  'Disabled for client and service roles until server-side quota and abuse controls are implemented and tested.';
comment on function public.invite_organization_member(uuid, uuid, text) is
  'Creates pending invitations with role hierarchy: owner may invite admin; owner/admin may invite manager; owner/admin/manager may invite member.';
comment on function public.accept_organization_invitation(uuid) is
  'Activates only the authenticated user''s own pending invitation.';
comment on function public.remove_organization_member(uuid, uuid) is
  'Removes memberships according to role hierarchy. Owner rows are immutable and require a future ownership-transfer workflow.';
