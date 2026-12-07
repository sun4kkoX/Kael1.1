-- Keep saved document history append-only and provide a trusted replay lookup
-- for a successful AI operation whose HTTP response may have been lost.

alter table public.kael_document_versions
  drop constraint if exists kael_document_versions_document_fk;

alter table public.kael_document_versions
  add constraint kael_document_versions_document_fk
  foreign key (organization_id, document_id)
  references public.kael_documents(organization_id, id)
  on delete restrict;

drop trigger if exists kael_document_versions_immutable
  on public.kael_document_versions;

create trigger kael_document_versions_immutable
before update or delete on public.kael_document_versions
for each row execute function private.reject_kael_document_version_mutation();

create or replace function public.get_kael_document_version_by_ai_usage_event(
  p_event_id uuid,
  p_actor_user_id uuid,
  p_organization_id uuid
)
returns table (
  document_id uuid,
  version_id uuid,
  version_number integer,
  title text,
  document_kind text,
  snapshot jsonb
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_event_id is null
     or p_actor_user_id is null
     or p_organization_id is null then
    raise exception using errcode = '22023',
      message = 'KAEL_DOCUMENT_LOOKUP_INPUT_INVALID';
  end if;

  return query
  select document.id,
         version.id,
         version.version_number,
         version.title,
         version.document_kind,
         version.snapshot
  from private.kael_ai_usage_events as usage_event
  join public.kael_document_versions as version
    on version.ai_usage_event_id = usage_event.id
  join public.kael_documents as document
    on document.id = version.document_id
   and document.organization_id = version.organization_id
  where usage_event.id = p_event_id
    and usage_event.actor_user_id = p_actor_user_id
    and usage_event.organization_id = p_organization_id
    and usage_event.status = 'committed'
    and version.created_by = p_actor_user_id
    and version.organization_id = p_organization_id
    and exists (
      select 1
      from public.organization_memberships as membership
      where membership.organization_id = p_organization_id
        and membership.user_id = p_actor_user_id
        and membership.status = 'active'
    );
end;
$function$;

revoke all on function public.get_kael_document_version_by_ai_usage_event(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_kael_document_version_by_ai_usage_event(uuid, uuid, uuid)
  to service_role;

comment on function public.get_kael_document_version_by_ai_usage_event(uuid, uuid, uuid) is
  'Trusted idempotency replay lookup. Returns only a committed AI-backed immutable version created by the actor while the actor still has active membership.';
