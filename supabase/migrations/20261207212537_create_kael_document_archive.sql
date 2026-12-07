-- KAEL document archive: persistent originals and deterministic analysis snapshots.
-- Depends on the multi-tenant foundation and plan/authorization migrations.
-- This migration is additive; it does not alter existing auth or tenant policies.

create table public.kael_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  uploaded_by uuid not null
    references auth.users(id) on delete restrict,
  original_filename text not null
    check (char_length(original_filename) between 1 and 255),
  file_format text not null
    check (file_format in ('csv', 'xlsx')),
  mime_type text not null,
  size_bytes bigint not null
    check (size_bytes between 1 and 10485760),
  sha256 text not null
    check (sha256 ~ '^[0-9a-f]{64}$'),
  storage_path text not null unique,
  status text not null default 'ready'
    check (status in ('ready', 'deleting')),
  deletion_requested_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),

  constraint kael_documents_mime_matches_format
    check (
      (file_format = 'csv' and mime_type = 'text/csv')
      or (
        file_format = 'xlsx'
        and mime_type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      )
    ),
  constraint kael_documents_path_matches_identity
    check (
      storage_path =
        organization_id::text || '/' ||
        uploaded_by::text || '/' ||
        id::text || '.' || file_format
    ),
  constraint kael_documents_deletion_state_valid
    check (
      (status = 'ready' and deletion_requested_at is null)
      or (status = 'deleting' and deletion_requested_at is not null)
    ),
  constraint kael_documents_org_hash_unique
    unique (organization_id, sha256),
  constraint kael_documents_id_org_unique
    unique (id, organization_id)
);

create index kael_documents_org_created_idx
  on public.kael_documents (organization_id, created_at desc);

create table public.kael_document_analyses (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null,
  organization_id uuid not null,
  analyzed_by uuid not null
    references auth.users(id) on delete restrict,
  engine_version text not null
    check (char_length(engine_version) between 1 and 80),
  result jsonb not null
    check (
      jsonb_typeof(result) = 'object'
      and pg_column_size(result) <= 4194304
    ),
  created_at timestamptz not null default clock_timestamp(),

  constraint kael_document_analyses_document_org_fkey
    foreign key (document_id, organization_id)
    references public.kael_documents(id, organization_id)
    on delete cascade
);

create index kael_document_analyses_org_created_idx
  on public.kael_document_analyses (organization_id, created_at desc);

create index kael_document_analyses_document_created_idx
  on public.kael_document_analyses (document_id, created_at desc);

alter table public.kael_documents enable row level security;
alter table public.kael_documents force row level security;
alter table public.kael_document_analyses enable row level security;
alter table public.kael_document_analyses force row level security;

revoke all on table public.kael_documents
  from public, anon, authenticated, service_role;
revoke all on table public.kael_document_analyses
  from public, anon, authenticated, service_role;

grant select, insert, delete on table public.kael_documents
  to authenticated;
grant update (status, deletion_requested_at)
  on table public.kael_documents to authenticated;

grant select, insert on table public.kael_document_analyses
  to authenticated;

create policy kael_documents_select_active_members
  on public.kael_documents
  for select
  to authenticated
  using (private.has_org_role(organization_id, null));

create policy kael_documents_insert_active_members
  on public.kael_documents
  for insert
  to authenticated
  with check (
    uploaded_by = (select auth.uid())
    and private.has_org_role(organization_id, null)
  );

create policy kael_documents_update_deletion_by_admins
  on public.kael_documents
  for update
  to authenticated
  using (
    private.has_org_role(organization_id, null)
    and (
      uploaded_by = (select auth.uid())
      or private.has_org_role(
        organization_id,
        array['owner', 'admin']::text[]
      )
    )
  )
  with check (
    private.has_org_role(organization_id, null)
    and (
      uploaded_by = (select auth.uid())
      or private.has_org_role(
        organization_id,
        array['owner', 'admin']::text[]
      )
    )
  );

create policy kael_documents_delete_by_admins
  on public.kael_documents
  for delete
  to authenticated
  using (
    private.has_org_role(organization_id, null)
    and (
      uploaded_by = (select auth.uid())
      or private.has_org_role(
        organization_id,
        array['owner', 'admin']::text[]
      )
    )
  );

create policy kael_document_analyses_select_active_members
  on public.kael_document_analyses
  for select
  to authenticated
  using (private.has_org_role(organization_id, null));

create policy kael_document_analyses_insert_active_members
  on public.kael_document_analyses
  for insert
  to authenticated
  with check (
    analyzed_by = (select auth.uid())
    and private.has_org_role(organization_id, null)
    and exists (
      select 1
      from public.kael_documents as document
      where document.id = document_id
        and document.organization_id = kael_document_analyses.organization_id
        and document.status = 'ready'
    )
  );

-- The original workbook is stored privately. Object paths are fixed as:
-- organization UUID / uploader UUID / document UUID.extension
insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'kael-documents',
  'kael-documents',
  false,
  10485760,
  array[
    'text/csv',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]::text[]
)
on conflict (id) do update
set name = excluded.name,
    public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists kael_document_objects_select_members
  on storage.objects;
create policy kael_document_objects_select_members
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'kael-documents'
    and cardinality(storage.foldername(name)) = 2
    and storage.filename(name) ~*
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(csv|xlsx)
  on storage.objects;
create policy kael_document_objects_insert_uploader
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'kael-documents'
    and cardinality(storage.foldername(name)) = 2
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and case
      when (storage.foldername(name))[1] ~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        null
      )
      else false
    end
  );

drop policy if exists kael_document_objects_delete_by_admins
  on storage.objects;
create policy kael_document_objects_delete_by_admins
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'kael-documents'
    and cardinality(storage.foldername(name)) = 2
    and storage.filename(name) ~*
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(csv|xlsx)

comment on table public.kael_documents is
  'Metadata for imported CSV/XLSX originals in the private kael-documents bucket. SHA-256 is unique per organization to prevent duplicate imports.';
comment on table public.kael_document_analyses is
  'Immutable JSON snapshots of server-computed spreadsheet analyses. Original rows remain in the private Storage object, not duplicated in this table.';
comment on column public.kael_documents.storage_path is
  'Must be organization_id/uploader_id/document_id.extension; the Storage RLS policies validate organization membership and uploader identity.';
comment on column public.kael_documents.status is
  'Deletion is resumable: mark deleting, remove the private Storage object, then delete the row (analyses cascade).';
comment on bucket storage.buckets is
  'KAEL original spreadsheet files are stored in this private bucket with tenant-scoped object RLS.';

    and case
      when (storage.foldername(name))[1] ~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
  on storage.objects;
create policy kael_document_objects_insert_uploader
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'kael-documents'
    and cardinality(storage.foldername(name)) = 2
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and case
      when (storage.foldername(name))[1] ~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        null
      )
      else false
    end
  );

drop policy if exists kael_document_objects_delete_by_admins
  on storage.objects;
create policy kael_document_objects_delete_by_admins
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'kael-documents'
    and case
      when cardinality(storage.foldername(name)) = 2
       and (storage.foldername(name))[1] ~*
         '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        array['owner', 'admin']::text[]
      )
      else false
    end
  );

comment on table public.kael_documents is
  'Metadata for imported CSV/XLSX originals in the private kael-documents bucket. SHA-256 is unique per organization to prevent duplicate imports.';
comment on table public.kael_document_analyses is
  'Immutable JSON snapshots of server-computed spreadsheet analyses. Original rows remain in the private Storage object, not duplicated in this table.';
comment on column public.kael_documents.storage_path is
  'Must be organization_id/uploader_id/document_id.extension; the Storage RLS policies validate organization membership and uploader identity.';
comment on column public.kael_documents.status is
  'Deletion is resumable: mark deleting, remove the private Storage object, then delete the row (analyses cascade).';
comment on bucket storage.buckets is
  'KAEL original spreadsheet files are stored in this private bucket with tenant-scoped object RLS.';

      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        null
      )
      else false
    end
  );

drop policy if exists kael_document_objects_insert_uploader
  on storage.objects;
create policy kael_document_objects_insert_uploader
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'kael-documents'
    and cardinality(storage.foldername(name)) = 2
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and case
      when (storage.foldername(name))[1] ~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        null
      )
      else false
    end
  );

drop policy if exists kael_document_objects_delete_by_admins
  on storage.objects;
create policy kael_document_objects_delete_by_admins
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'kael-documents'
    and case
      when cardinality(storage.foldername(name)) = 2
       and (storage.foldername(name))[1] ~*
         '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        array['owner', 'admin']::text[]
      )
      else false
    end
  );

comment on table public.kael_documents is
  'Metadata for imported CSV/XLSX originals in the private kael-documents bucket. SHA-256 is unique per organization to prevent duplicate imports.';
comment on table public.kael_document_analyses is
  'Immutable JSON snapshots of server-computed spreadsheet analyses. Original rows remain in the private Storage object, not duplicated in this table.';
comment on column public.kael_documents.storage_path is
  'Must be organization_id/uploader_id/document_id.extension; the Storage RLS policies validate organization membership and uploader identity.';
comment on column public.kael_documents.status is
  'Deletion is resumable: mark deleting, remove the private Storage object, then delete the row (analyses cascade).';
comment on bucket storage.buckets is
  'KAEL original spreadsheet files are stored in this private bucket with tenant-scoped object RLS.';

    and case
      when (storage.foldername(name))[1] ~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}

comment on table public.kael_documents is
  'Metadata for imported CSV/XLSX originals in the private kael-documents bucket. SHA-256 is unique per organization to prevent duplicate imports.';
comment on table public.kael_document_analyses is
  'Immutable JSON snapshots of server-computed spreadsheet analyses. Original rows remain in the private Storage object, not duplicated in this table.';
comment on column public.kael_documents.storage_path is
  'Must be organization_id/uploader_id/document_id.extension; the Storage RLS policies validate organization membership and uploader identity.';
comment on column public.kael_documents.status is
  'Deletion is resumable: mark deleting, remove the private Storage object, then delete the row (analyses cascade).';
comment on bucket storage.buckets is
  'KAEL original spreadsheet files are stored in this private bucket with tenant-scoped object RLS.';

    and case
      when (storage.foldername(name))[1] ~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
  on storage.objects;
create policy kael_document_objects_insert_uploader
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'kael-documents'
    and cardinality(storage.foldername(name)) = 2
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and case
      when (storage.foldername(name))[1] ~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        null
      )
      else false
    end
  );

drop policy if exists kael_document_objects_delete_by_admins
  on storage.objects;
create policy kael_document_objects_delete_by_admins
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'kael-documents'
    and case
      when cardinality(storage.foldername(name)) = 2
       and (storage.foldername(name))[1] ~*
         '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        array['owner', 'admin']::text[]
      )
      else false
    end
  );

comment on table public.kael_documents is
  'Metadata for imported CSV/XLSX originals in the private kael-documents bucket. SHA-256 is unique per organization to prevent duplicate imports.';
comment on table public.kael_document_analyses is
  'Immutable JSON snapshots of server-computed spreadsheet analyses. Original rows remain in the private Storage object, not duplicated in this table.';
comment on column public.kael_documents.storage_path is
  'Must be organization_id/uploader_id/document_id.extension; the Storage RLS policies validate organization membership and uploader identity.';
comment on column public.kael_documents.status is
  'Deletion is resumable: mark deleting, remove the private Storage object, then delete the row (analyses cascade).';
comment on bucket storage.buckets is
  'KAEL original spreadsheet files are stored in this private bucket with tenant-scoped object RLS.';

      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        null
      )
      else false
    end
  );

drop policy if exists kael_document_objects_insert_uploader
  on storage.objects;
create policy kael_document_objects_insert_uploader
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'kael-documents'
    and cardinality(storage.foldername(name)) = 2
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and case
      when (storage.foldername(name))[1] ~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        null
      )
      else false
    end
  );

drop policy if exists kael_document_objects_delete_by_admins
  on storage.objects;
create policy kael_document_objects_delete_by_admins
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'kael-documents'
    and case
      when cardinality(storage.foldername(name)) = 2
       and (storage.foldername(name))[1] ~*
         '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        array['owner', 'admin']::text[]
      )
      else false
    end
  );

comment on table public.kael_documents is
  'Metadata for imported CSV/XLSX originals in the private kael-documents bucket. SHA-256 is unique per organization to prevent duplicate imports.';
comment on table public.kael_document_analyses is
  'Immutable JSON snapshots of server-computed spreadsheet analyses. Original rows remain in the private Storage object, not duplicated in this table.';
comment on column public.kael_documents.storage_path is
  'Must be organization_id/uploader_id/document_id.extension; the Storage RLS policies validate organization membership and uploader identity.';
comment on column public.kael_documents.status is
  'Deletion is resumable: mark deleting, remove the private Storage object, then delete the row (analyses cascade).';
comment on bucket storage.buckets is
  'KAEL original spreadsheet files are stored in this private bucket with tenant-scoped object RLS.';

      then (
        private.has_org_role(
          (storage.foldername(name))[1]::uuid,
          null
        )
        and (
          (storage.foldername(name))[2] = (select auth.uid())::text
          or private.has_org_role(
            (storage.foldername(name))[1]::uuid,
            array['owner', 'admin']::text[]
          )
        )
      )
      else false
    end
  );

comment on table public.kael_documents is
  'Metadata for imported CSV/XLSX originals in the private kael-documents bucket. SHA-256 is unique per organization to prevent duplicate imports.';
comment on table public.kael_document_analyses is
  'Immutable JSON snapshots of server-computed spreadsheet analyses. Original rows remain in the private Storage object, not duplicated in this table.';
comment on column public.kael_documents.storage_path is
  'Must be organization_id/uploader_id/document_id.extension; the Storage RLS policies validate organization membership and uploader identity.';
comment on column public.kael_documents.status is
  'Deletion is resumable: mark deleting, remove the private Storage object, then delete the row (analyses cascade).';
comment on bucket storage.buckets is
  'KAEL original spreadsheet files are stored in this private bucket with tenant-scoped object RLS.';

    and case
      when (storage.foldername(name))[1] ~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
  on storage.objects;
create policy kael_document_objects_insert_uploader
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'kael-documents'
    and cardinality(storage.foldername(name)) = 2
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and case
      when (storage.foldername(name))[1] ~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        null
      )
      else false
    end
  );

drop policy if exists kael_document_objects_delete_by_admins
  on storage.objects;
create policy kael_document_objects_delete_by_admins
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'kael-documents'
    and case
      when cardinality(storage.foldername(name)) = 2
       and (storage.foldername(name))[1] ~*
         '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        array['owner', 'admin']::text[]
      )
      else false
    end
  );

comment on table public.kael_documents is
  'Metadata for imported CSV/XLSX originals in the private kael-documents bucket. SHA-256 is unique per organization to prevent duplicate imports.';
comment on table public.kael_document_analyses is
  'Immutable JSON snapshots of server-computed spreadsheet analyses. Original rows remain in the private Storage object, not duplicated in this table.';
comment on column public.kael_documents.storage_path is
  'Must be organization_id/uploader_id/document_id.extension; the Storage RLS policies validate organization membership and uploader identity.';
comment on column public.kael_documents.status is
  'Deletion is resumable: mark deleting, remove the private Storage object, then delete the row (analyses cascade).';
comment on bucket storage.buckets is
  'KAEL original spreadsheet files are stored in this private bucket with tenant-scoped object RLS.';

      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        null
      )
      else false
    end
  );

drop policy if exists kael_document_objects_insert_uploader
  on storage.objects;
create policy kael_document_objects_insert_uploader
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'kael-documents'
    and cardinality(storage.foldername(name)) = 2
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and case
      when (storage.foldername(name))[1] ~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        null
      )
      else false
    end
  );

drop policy if exists kael_document_objects_delete_by_admins
  on storage.objects;
create policy kael_document_objects_delete_by_admins
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'kael-documents'
    and case
      when cardinality(storage.foldername(name)) = 2
       and (storage.foldername(name))[1] ~*
         '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.has_org_role(
        (storage.foldername(name))[1]::uuid,
        array['owner', 'admin']::text[]
      )
      else false
    end
  );

comment on table public.kael_documents is
  'Metadata for imported CSV/XLSX originals in the private kael-documents bucket. SHA-256 is unique per organization to prevent duplicate imports.';
comment on table public.kael_document_analyses is
  'Immutable JSON snapshots of server-computed spreadsheet analyses. Original rows remain in the private Storage object, not duplicated in this table.';
comment on column public.kael_documents.storage_path is
  'Must be organization_id/uploader_id/document_id.extension; the Storage RLS policies validate organization membership and uploader identity.';
comment on column public.kael_documents.status is
  'Deletion is resumable: mark deleting, remove the private Storage object, then delete the row (analyses cascade).';
comment on bucket storage.buckets is
  'KAEL original spreadsheet files are stored in this private bucket with tenant-scoped object RLS.';
