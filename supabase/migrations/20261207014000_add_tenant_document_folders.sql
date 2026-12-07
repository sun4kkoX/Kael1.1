-- Tenant-scoped document folders. Folder writes are only available through trusted RPCs.

create table public.kael_document_folders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  name text not null
    check (
      name = btrim(name)
      and char_length(name) between 1 and 64
      and position('/' in name) = 0
      and position(chr(92) in name) = 0
    ),
  created_by uuid not null
    references auth.users(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint kael_document_folders_org_id_unique unique (organization_id, id)
);

create unique index kael_document_folders_org_name_unique
  on public.kael_document_folders (organization_id, lower(name));

create index kael_document_folders_org_updated_idx
  on public.kael_document_folders (organization_id, updated_at desc, id);

alter table public.kael_documents
  add column folder_id uuid null
  references public.kael_document_folders(id)
  on delete restrict;

create index kael_documents_org_folder_updated_idx
  on public.kael_documents (organization_id, folder_id, updated_at desc, id);

alter table public.kael_document_folders enable row level security;

revoke all on table public.kael_document_folders
  from public, anon, authenticated, service_role;
grant select on table public.kael_document_folders to authenticated;

create policy kael_document_folders_select_active_members
  on public.kael_document_folders
  for select
  to authenticated
  using (private.has_org_role(organization_id, null));

create or replace function private.validate_kael_document_folder_tenant()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.folder_id is not null and not exists (
    select 1
    from public.kael_document_folders as folder
    where folder.id = new.folder_id
      and folder.organization_id = new.organization_id
  ) then
    raise exception using errcode = '23503',
      message = 'KAEL_DOCUMENT_FOLDER_ORGANIZATION_MISMATCH';
  end if;

  return new;
end;
$function$;

revoke all on function private.validate_kael_document_folder_tenant()
  from public, anon, authenticated, service_role;

create trigger validate_kael_document_folder_tenant
before insert or update of organization_id, folder_id
on public.kael_documents
for each row
execute function private.validate_kael_document_folder_tenant();

create or replace function public.create_kael_document_folder(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_name text
)
returns table (folder_id uuid, name text, created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_folder public.kael_document_folders%rowtype;
begin
  if p_organization_id is null
     or p_actor_user_id is null
     or char_length(v_name) not between 1 and 64
     or position('/' in v_name) > 0
     or position(chr(92) in v_name) > 0 then
    raise exception using errcode = '22023',
      message = 'KAEL_DOCUMENT_FOLDER_INPUT_INVALID';
  end if;

  if not exists (
    select 1 from auth.users as actor
    where actor.id = p_actor_user_id
      and coalesce(actor.is_anonymous, false) = false
  ) then
    raise exception using errcode = '42501',
      message = 'KAEL_DOCUMENT_ACTOR_INVALID';
  end if;

  perform 1
  from public.organization_memberships as membership
  where membership.organization_id = p_organization_id
    and membership.user_id = p_actor_user_id
    and membership.status = 'active'
  for share;

  if not found then
    raise exception using errcode = '42501',
      message = 'KAEL_DOCUMENT_ORGANIZATION_ACCESS_DENIED';
  end if;

  insert into public.kael_document_folders (
    organization_id, name, created_by
  )
  values (p_organization_id, v_name, p_actor_user_id)
  returning * into v_folder;

  return query select v_folder.id, v_folder.name, v_folder.created_at;
end;
$function$;

create or replace function public.rename_kael_document_folder(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_folder_id uuid,
  p_name text
)
returns table (folder_id uuid, name text, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_folder public.kael_document_folders%rowtype;
begin
  if p_organization_id is null
     or p_actor_user_id is null
     or p_folder_id is null
     or char_length(v_name) not between 1 and 64
     or position('/' in v_name) > 0
     or position(chr(92) in v_name) > 0 then
    raise exception using errcode = '22023',
      message = 'KAEL_DOCUMENT_FOLDER_INPUT_INVALID';
  end if;

  perform 1
  from public.organization_memberships as membership
  where membership.organization_id = p_organization_id
    and membership.user_id = p_actor_user_id
    and membership.status = 'active'
  for share;

  if not found then
    raise exception using errcode = '42501',
      message = 'KAEL_DOCUMENT_ORGANIZATION_ACCESS_DENIED';
  end if;

  update public.kael_document_folders as folder
  set name = v_name,
      updated_at = clock_timestamp()
  where folder.id = p_folder_id
    and folder.organization_id = p_organization_id
  returning * into v_folder;

  if not found then
    raise exception using errcode = 'P0002',
      message = 'KAEL_DOCUMENT_FOLDER_NOT_FOUND';
  end if;

  return query select v_folder.id, v_folder.name, v_folder.updated_at;
end;
$function$;

create or replace function public.move_kael_document_to_folder(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_document_id uuid,
  p_folder_id uuid default null
)
returns table (document_id uuid, folder_id uuid, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_document public.kael_documents%rowtype;
begin
  if p_organization_id is null
     or p_actor_user_id is null
     or p_document_id is null then
    raise exception using errcode = '22023',
      message = 'KAEL_DOCUMENT_FOLDER_INPUT_INVALID';
  end if;

  perform 1
  from public.organization_memberships as membership
  where membership.organization_id = p_organization_id
    and membership.user_id = p_actor_user_id
    and membership.status = 'active'
  for share;

  if not found then
    raise exception using errcode = '42501',
      message = 'KAEL_DOCUMENT_ORGANIZATION_ACCESS_DENIED';
  end if;

  if p_folder_id is not null and not exists (
    select 1
    from public.kael_document_folders as folder
    where folder.id = p_folder_id
      and folder.organization_id = p_organization_id
  ) then
    raise exception using errcode = 'P0002',
      message = 'KAEL_DOCUMENT_FOLDER_NOT_FOUND';
  end if;

  update public.kael_documents as document
  set folder_id = p_folder_id,
      updated_at = clock_timestamp()
  where document.id = p_document_id
    and document.organization_id = p_organization_id
  returning * into v_document;

  if not found then
    raise exception using errcode = 'P0002',
      message = 'KAEL_DOCUMENT_NOT_FOUND';
  end if;

  return query select v_document.id, v_document.folder_id, v_document.updated_at;
end;
$function$;

create or replace function public.delete_kael_document_folder(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_folder_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_deleted integer;
begin
  if p_organization_id is null
     or p_actor_user_id is null
     or p_folder_id is null then
    raise exception using errcode = '22023',
      message = 'KAEL_DOCUMENT_FOLDER_INPUT_INVALID';
  end if;

  perform 1
  from public.organization_memberships as membership
  where membership.organization_id = p_organization_id
    and membership.user_id = p_actor_user_id
    and membership.status = 'active'
  for share;

  if not found then
    raise exception using errcode = '42501',
      message = 'KAEL_DOCUMENT_ORGANIZATION_ACCESS_DENIED';
  end if;

  -- Documents are moved to the root; their immutable versions remain intact.
  update public.kael_documents as document
  set folder_id = null,
      updated_at = clock_timestamp()
  where document.organization_id = p_organization_id
    and document.folder_id = p_folder_id;

  delete from public.kael_document_folders as folder
  where folder.id = p_folder_id
    and folder.organization_id = p_organization_id;

  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    raise exception using errcode = 'P0002',
      message = 'KAEL_DOCUMENT_FOLDER_NOT_FOUND';
  end if;

  return true;
end;
$function$;

revoke all on function public.create_kael_document_folder(uuid, uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.rename_kael_document_folder(uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.move_kael_document_to_folder(uuid, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.delete_kael_document_folder(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

grant execute on function public.create_kael_document_folder(uuid, uuid, text)
  to service_role;
grant execute on function public.rename_kael_document_folder(uuid, uuid, uuid, text)
  to service_role;
grant execute on function public.move_kael_document_to_folder(uuid, uuid, uuid, uuid)
  to service_role;
grant execute on function public.delete_kael_document_folder(uuid, uuid, uuid)
  to service_role;

comment on table public.kael_document_folders is
  'Tenant-scoped document folders. Read access is RLS-controlled; all writes use trusted RPCs.';
