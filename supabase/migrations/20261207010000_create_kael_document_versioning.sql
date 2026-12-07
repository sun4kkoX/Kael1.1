-- KAEL document persistence with immutable, tenant-scoped versions.
-- All writes use the trusted backend RPC. No client receives direct write grants.

create table public.kael_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  title text not null
    check (title = btrim(title) and char_length(title) between 1 and 120),
  document_kind text not null
    check (document_kind in ('spreadsheet', 'pdf', 'presentation')),
  current_version_number integer not null default 0
    check (current_version_number >= 0),
  created_by uuid not null
    references auth.users(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint kael_documents_org_id_unique unique (organization_id, id)
);

create index kael_documents_org_updated_idx
  on public.kael_documents (organization_id, updated_at desc, id);

create table public.kael_document_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  document_id uuid not null,
  version_number integer not null check (version_number > 0),
  save_request_id uuid not null,
  title text not null
    check (title = btrim(title) and char_length(title) between 1 and 120),
  document_kind text not null
    check (document_kind in ('spreadsheet', 'pdf', 'presentation')),
  snapshot jsonb not null
    check (
      jsonb_typeof(snapshot) = 'object'
      and octet_length(snapshot::text) <= 5000000
    ),
  created_by uuid not null
    references auth.users(id) on delete restrict,
  ai_usage_event_id uuid
    references private.kael_ai_usage_events(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  constraint kael_document_versions_document_fk
    foreign key (organization_id, document_id)
    references public.kael_documents(organization_id, id)
    on delete cascade,
  constraint kael_document_versions_number_unique
    unique (document_id, version_number),
  constraint kael_document_versions_save_request_unique
    unique (organization_id, save_request_id),
  constraint kael_document_versions_ai_event_unique
    unique (ai_usage_event_id)
);

create index kael_document_versions_org_document_idx
  on public.kael_document_versions (organization_id, document_id, version_number desc);

alter table public.kael_documents enable row level security;
alter table public.kael_document_versions enable row level security;

revoke all on table public.kael_documents
  from public, anon, authenticated, service_role;
revoke all on table public.kael_document_versions
  from public, anon, authenticated, service_role;

grant select on table public.kael_documents to authenticated;
grant select on table public.kael_document_versions to authenticated;

create policy kael_documents_select_active_members
  on public.kael_documents
  for select
  to authenticated
  using (private.has_org_role(organization_id, null));

create policy kael_document_versions_select_active_members
  on public.kael_document_versions
  for select
  to authenticated
  using (private.has_org_role(organization_id, null));

create or replace function private.reject_kael_document_version_mutation()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception using errcode = '55000',
    message = 'KAEL_DOCUMENT_VERSIONS_ARE_IMMUTABLE';
end;
$function$;

revoke all on function private.reject_kael_document_version_mutation()
  from public, anon, authenticated, service_role;

create trigger kael_document_versions_immutable
before update or delete on public.kael_document_versions
for each row execute function private.reject_kael_document_version_mutation();

create or replace function public.save_kael_document_version(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_document_id uuid,
  p_save_request_id uuid,
  p_title text,
  p_document_kind text,
  p_snapshot jsonb,
  p_ai_usage_event_id uuid default null
)
returns table (
  document_id uuid,
  version_id uuid,
  version_number integer,
  is_idempotent boolean,
  ai_usage_status text
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_document public.kael_documents%rowtype;
  v_version public.kael_document_versions%rowtype;
  v_usage private.kael_ai_usage_events%rowtype;
  v_title text := btrim(coalesce(p_title, ''));
  v_version_number integer;
  v_ai_usage_status text := 'not_applicable';
begin
  if p_organization_id is null
     or p_actor_user_id is null
     or p_save_request_id is null
     or char_length(v_title) not between 1 and 120
     or p_document_kind is null
     or p_document_kind not in ('spreadsheet', 'pdf', 'presentation')
     or p_snapshot is null
     or jsonb_typeof(p_snapshot) is distinct from 'object'
     or octet_length(p_snapshot::text) > 5000000 then
    raise exception using errcode = '22023',
      message = 'KAEL_DOCUMENT_INPUT_INVALID';
  end if;

  if not exists (
    select 1
    from auth.users as actor
    where actor.id = p_actor_user_id
      and coalesce(actor.is_anonymous, false) = false
  ) then
    raise exception using errcode = '42501',
      message = 'KAEL_DOCUMENT_ACTOR_INVALID';
  end if;

  -- Lock and verify the active membership before looking up a document or
  -- idempotency key. This prevents cross-tenant probing through this RPC.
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

  -- A repeated save request returns the original version only when every
  -- material field matches. It can never create a second version or charge.
  select version.*
    into v_version
  from public.kael_document_versions as version
  where version.organization_id = p_organization_id
    and version.save_request_id = p_save_request_id
  for update;

  if found then
    if v_version.created_by <> p_actor_user_id
       or v_version.title <> v_title
       or v_version.document_kind <> p_document_kind
       or v_version.snapshot is distinct from p_snapshot
       or v_version.ai_usage_event_id is distinct from p_ai_usage_event_id
       or (p_document_id is not null and v_version.document_id <> p_document_id) then
      raise exception using errcode = 'P0001',
        message = 'KAEL_DOCUMENT_IDEMPOTENCY_CONFLICT';
    end if;

    return query
      select v_version.document_id,
             v_version.id,
             v_version.version_number,
             true,
             case
               when v_version.ai_usage_event_id is null then 'not_applicable'
               else 'committed'
             end;
    return;
  end if;

  -- When present, the AI reservation must belong to the same active actor
  -- and organization and must have a successful provider attempt. The
  -- eventual commit happens in this transaction, after the version insert.
  if p_ai_usage_event_id is not null then
    select usage_event.*
      into v_usage
    from private.kael_ai_usage_events as usage_event
    where usage_event.id = p_ai_usage_event_id
      and usage_event.organization_id = p_organization_id
      and usage_event.actor_user_id = p_actor_user_id
    for update;

    if not found then
      raise exception using errcode = '42501',
        message = 'KAEL_AI_USAGE_EVENT_ACCESS_DENIED';
    end if;

    if v_usage.status <> 'reserved'
       or v_usage.expires_at <= clock_timestamp() then
      raise exception using errcode = 'P0001',
        message = 'KAEL_AI_USAGE_RESERVATION_NOT_ACTIVE';
    end if;

    if not exists (
      select 1
      from private.kael_ai_usage_attempts as attempt
      where attempt.usage_event_id = p_ai_usage_event_id
        and attempt.status = 'succeeded'
    ) then
      raise exception using errcode = 'P0001',
        message = 'KAEL_AI_SUCCESSFUL_ATTEMPT_REQUIRED';
    end if;
  end if;

  if p_document_id is null then
    insert into public.kael_documents (
      organization_id,
      title,
      document_kind,
      created_by
    )
    values (
      p_organization_id,
      v_title,
      p_document_kind,
      p_actor_user_id
    )
    returning * into v_document;
  else
    select document.*
      into v_document
    from public.kael_documents as document
    where document.id = p_document_id
      and document.organization_id = p_organization_id
    for update;

    if not found then
      raise exception using errcode = 'P0002',
        message = 'KAEL_DOCUMENT_NOT_FOUND';
    end if;
  end if;

  v_version_number := v_document.current_version_number + 1;

  insert into public.kael_document_versions (
    organization_id,
    document_id,
    version_number,
    save_request_id,
    title,
    document_kind,
    snapshot,
    created_by,
    ai_usage_event_id
  )
  values (
    p_organization_id,
    v_document.id,
    v_version_number,
    p_save_request_id,
    v_title,
    p_document_kind,
    p_snapshot,
    p_actor_user_id,
    p_ai_usage_event_id
  )
  returning * into v_version;

  update public.kael_documents as document
  set title = v_title,
      document_kind = p_document_kind,
      current_version_number = v_version_number,
      updated_at = clock_timestamp()
  where document.id = v_document.id
    and document.organization_id = p_organization_id;

  if p_ai_usage_event_id is not null then
    v_ai_usage_status := public.commit_kael_ai_usage(
      p_ai_usage_event_id,
      p_actor_user_id
    );

    if v_ai_usage_status <> 'committed' then
      raise exception using errcode = 'P0001',
        message = 'KAEL_AI_USAGE_COMMIT_FAILED';
    end if;
  end if;

  return query
    select v_document.id,
           v_version.id,
           v_version_number,
           false,
           v_ai_usage_status;
end;
$function$;

revoke all on function public.save_kael_document_version(
  uuid, uuid, uuid, uuid, text, text, jsonb, uuid
) from public, anon, authenticated, service_role;
grant execute on function public.save_kael_document_version(
  uuid, uuid, uuid, uuid, text, text, jsonb, uuid
) to service_role;

comment on table public.kael_documents is
  'Tenant-scoped KAEL document metadata. Writes are performed only by the trusted save RPC.';
comment on table public.kael_document_versions is
  'Append-only immutable document snapshots. Every successful save creates one numbered version; AI quota is committed atomically with the version when an AI usage event is supplied.';
comment on function public.save_kael_document_version(
  uuid, uuid, uuid, uuid, text, text, jsonb, uuid
) is
  'Trusted backend save boundary. Enforces active tenant membership, save idempotency, append-only version creation, and atomic AI usage commit.';
