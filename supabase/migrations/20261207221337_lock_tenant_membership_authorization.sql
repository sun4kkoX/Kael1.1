-- Serialize tenant permission checks with membership mutations.
-- Lock the actor membership before authorizing an invitation/removal, and
-- lock the target membership before evaluating its role and deleting it.
-- This prevents a concurrent self-leave/removal from racing an already
-- authorized RPC and changing the actor's effective role mid-operation.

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
  v_actor_role text;
begin
  if v_actor_id is null
     or lower(coalesce(auth.jwt() ->> 'is_anonymous', 'false')) = 'true' then
    raise exception using errcode = '42501',
      message = 'Authenticated account required.';
  end if;

  if p_organization_id is null
     or p_user_id is null
     or p_user_id = v_actor_id then
    raise exception using errcode = '22023',
      message = 'Choose another registered user to invite.';
  end if;

  if p_member_role is null
     or p_member_role not in ('admin', 'manager', 'member') then
    raise exception using errcode = '22023',
      message = 'Requested organization role is invalid.';
  end if;

  -- Lock the caller's active membership. A concurrent self-leave or
  -- removal of this caller must wait until this authorized operation ends.
  select membership.member_role
    into v_actor_role
  from public.organization_memberships as membership
  where membership.organization_id = p_organization_id
    and membership.user_id = v_actor_id
    and membership.status = 'active'
  for update;

  if not found then
    raise exception using errcode = '42501',
      message = 'Insufficient organization permissions.';
  end if;

  if p_member_role = 'admin' and v_actor_role <> 'owner' then
    raise exception using errcode = '42501',
      message = 'Only an organization owner can invite an admin.';
  elsif p_member_role = 'manager'
        and v_actor_role not in ('owner', 'admin') then
    raise exception using errcode = '42501',
      message = 'Only an owner or admin can invite a manager.';
  elsif p_member_role = 'member'
        and v_actor_role not in ('owner', 'admin', 'manager') then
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

comment on function public.invite_organization_member(uuid, uuid, text) is
  'Creates pending invitations using the tenant role hierarchy. Locks the actor membership while authorizing to serialize concurrent self-leave/removal.';

revoke all on function public.invite_organization_member(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.invite_organization_member(uuid, uuid, text)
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
  v_actor_role text;
  v_target_role text;
begin
  if v_actor_id is null
     or lower(coalesce(auth.jwt() ->> 'is_anonymous', 'false')) = 'true' then
    raise exception using errcode = '42501',
      message = 'Authenticated account required.';
  end if;

  if p_organization_id is null or p_user_id is null then
    raise exception using errcode = '22023',
      message = 'Organization and target user are required.';
  end if;

  if p_user_id = v_actor_id then
    -- Self-removal remains available to active, invited, and suspended
    -- non-owners. Locking the row prevents concurrent role-changing actions.
    select membership.member_role
      into v_target_role
    from public.organization_memberships as membership
    where membership.organization_id = p_organization_id
      and membership.user_id = v_actor_id
    for update;

    if not found then
      raise exception using errcode = 'P0002',
        message = 'Organization membership not found.';
    end if;

    if v_target_role = 'owner' then
      raise exception using errcode = '42501',
        message = 'Organization ownership cannot be removed by this operation.';
    end if;
  else
    -- Lock both rows in deterministic user_id order. Stable lock ordering
    -- avoids deadlocks when two administrators concurrently target each
    -- other's memberships, while still serializing against self-leave.
    perform membership.user_id
    from public.organization_memberships as membership
    where membership.organization_id = p_organization_id
      and (
        (
          membership.user_id = v_actor_id
          and membership.status = 'active'
        )
        or (
          membership.user_id = p_user_id
          and membership.status in ('active', 'invited', 'suspended')
        )
      )
    order by membership.user_id
    for update;

    select membership.member_role
      into v_actor_role
    from public.organization_memberships as membership
    where membership.organization_id = p_organization_id
      and membership.user_id = v_actor_id
      and membership.status = 'active';

    if not found then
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
      v_actor_role = 'owner'
      or (
        v_actor_role = 'admin'
        and v_target_role in ('manager', 'member')
      )
      or (
        v_actor_role = 'manager'
        and v_target_role = 'member'
      )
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

comment on function public.remove_organization_member(uuid, uuid) is
  'Allows self-removal by non-owners or role-authorized removal. Locks actor and target memberships to serialize against concurrent membership changes.';

revoke all on function public.remove_organization_member(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.remove_organization_member(uuid, uuid)
  to authenticated;

