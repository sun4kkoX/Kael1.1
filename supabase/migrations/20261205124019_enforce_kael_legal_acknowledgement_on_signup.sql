
create or replace function private.require_kael_legal_acknowledgement()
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
begin
  acknowledgement := new.raw_user_meta_data -> 'kael_legal_acknowledgement';

  if acknowledgement is null
     or acknowledgement ->> 'accepted' is distinct from 'true' then
    raise exception using
      errcode = '23514',
      message = 'KAEL_LEGAL_ACKNOWLEDGEMENT_REQUIRED';
  end if;

  terms_version := acknowledgement ->> 'terms_version';
  privacy_version := acknowledgement ->> 'privacy_version';
  action_type := acknowledgement ->> 'action';

  if action_type = 'draft_acknowledgement' then
    expected_status := 'draft';
  elsif action_type = 'acceptance' then
    expected_status := 'published';
  else
    raise exception using
      errcode = '23514',
      message = 'KAEL_LEGAL_DOCUMENT_ACTION_INVALID';
  end if;

  if terms_version is null or privacy_version is null then
    raise exception using
      errcode = '23514',
      message = 'KAEL_LEGAL_DOCUMENT_VERSION_REQUIRED';
  end if;

  if not exists (
    select 1
    from private.legal_document_versions d
    where d.document_type = 'terms'
      and d.version = terms_version
      and d.status = expected_status
  ) then
    raise exception using
      errcode = '23514',
      message = 'KAEL_TERMS_VERSION_NOT_CURRENT';
  end if;

  if not exists (
    select 1
    from private.legal_document_versions d
    where d.document_type = 'privacy'
      and d.version = privacy_version
      and d.status = expected_status
  ) then
    raise exception using
      errcode = '23514',
      message = 'KAEL_PRIVACY_VERSION_NOT_CURRENT';
  end if;

  return new;
end;
$$;

revoke all on function private.require_kael_legal_acknowledgement() from public, anon, authenticated;

create trigger require_kael_legal_acknowledgement
before insert on auth.users
for each row
execute function private.require_kael_legal_acknowledgement();
