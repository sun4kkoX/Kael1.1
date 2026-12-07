
create table private.legal_document_versions (
  document_type text not null
    check (document_type in ('terms', 'privacy')),
  version text not null,
  status text not null default 'draft'
    check (status in ('draft', 'published')),
  public_path text,
  effective_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (document_type, version),
  constraint legal_document_published_fields_check
    check (
      (status = 'draft' and effective_at is null)
      or
      (status = 'published' and effective_at is not null and public_path is not null)
    )
);

insert into private.legal_document_versions
  (document_type, version, status)
values
  ('terms', '0.1-draft-2026-12-03', 'draft'),
  ('privacy', '0.1-draft-2026-12-03', 'draft');

create table private.legal_acceptance_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  document_type text not null
    check (document_type in ('terms', 'privacy')),
  document_version text not null,
  event_type text not null
    check (event_type in ('draft_acknowledgement', 'acceptance')),
  source text not null
    check (source in ('signup', 'account_metadata_update')),
  recorded_at timestamptz not null default clock_timestamp(),
  constraint legal_acceptance_document_version_fkey
    foreign key (document_type, document_version)
    references private.legal_document_versions (document_type, version),
  constraint legal_acceptance_unique_event
    unique (user_id, document_type, document_version, event_type)
);

alter table private.legal_document_versions enable row level security;
alter table private.legal_acceptance_events enable row level security;

revoke all on table private.legal_document_versions from public, anon, authenticated;
revoke all on table private.legal_acceptance_events from public, anon, authenticated;

comment on table private.legal_document_versions is
  'Internal registry of KAEL legal-document versions. Draft versions are not publishable.';
comment on table private.legal_acceptance_events is
  'Server-recorded user acknowledgements/acceptances of exact KAEL legal-document versions. No client-role access.';

create or replace function private.capture_kael_legal_acknowledgement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  acknowledgement jsonb;
  terms_version text;
  privacy_version text;
  action_type text;
  expected_status text;
  event_source text;
begin
  acknowledgement := new.raw_user_meta_data -> 'kael_legal_acknowledgement';

  if acknowledgement is null
     or acknowledgement ->> 'accepted' is distinct from 'true' then
    return new;
  end if;

  terms_version := acknowledgement ->> 'terms_version';
  privacy_version := acknowledgement ->> 'privacy_version';
  action_type := acknowledgement ->> 'action';

  if action_type = 'draft_acknowledgement' then
    expected_status := 'draft';
  elsif action_type = 'acceptance' then
    expected_status := 'published';
  else
    return new;
  end if;

  if terms_version is null or privacy_version is null then
    return new;
  end if;

  if not exists (
    select 1
    from private.legal_document_versions d
    where d.document_type = 'terms'
      and d.version = terms_version
      and d.status = expected_status
  ) then
    return new;
  end if;

  if not exists (
    select 1
    from private.legal_document_versions d
    where d.document_type = 'privacy'
      and d.version = privacy_version
      and d.status = expected_status
  ) then
    return new;
  end if;

  event_source := case
    when tg_op = 'INSERT' then 'signup'
    else 'account_metadata_update'
  end;

  insert into private.legal_acceptance_events
    (user_id, document_type, document_version, event_type, source)
  values
    (new.id, 'terms', terms_version, action_type, event_source),
    (new.id, 'privacy', privacy_version, action_type, event_source)
  on conflict (user_id, document_type, document_version, event_type)
  do nothing;

  return new;
end;
$$;

revoke all on function private.capture_kael_legal_acknowledgement() from public, anon, authenticated;

create trigger on_auth_user_legal_acknowledgement
after insert or update of raw_user_meta_data on auth.users
for each row
execute function private.capture_kael_legal_acknowledgement();
