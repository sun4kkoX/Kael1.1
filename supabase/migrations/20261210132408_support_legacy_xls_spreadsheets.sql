-- Extend the private KAEL document archive to support legacy BIFF .xls workbooks.
-- The Calamine reader extracts worksheet values only; it does not execute VBA macros.

alter table public.kael_documents
  drop constraint if exists kael_documents_file_format_check;

alter table public.kael_documents
  add constraint kael_documents_file_format_check
  check (file_format in ('csv', 'xls', 'xlsx', 'xlsm'));

alter table public.kael_documents
  drop constraint if exists kael_documents_mime_matches_format;

alter table public.kael_documents
  add constraint kael_documents_mime_matches_format
  check (
    (file_format = 'csv' and mime_type = 'text/csv')
    or (
      file_format = 'xls'
      and mime_type = 'application/vnd.ms-excel'
    )
    or (
      file_format = 'xlsx'
      and mime_type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    or (
      file_format = 'xlsm'
      and mime_type = 'application/vnd.ms-excel.sheet.macroEnabled.12'
    )
  );

update storage.buckets
set allowed_mime_types = array[
  'text/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel.sheet.macroEnabled.12'
]::text[]
where id = 'kael-documents';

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
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(csv|xls|xlsx|xlsm)$'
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
    and storage.filename(name) ~*
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(csv|xls|xlsx|xlsm)$'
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

drop policy if exists kael_document_objects_delete_owners_or_uploader
  on storage.objects;
create policy kael_document_objects_delete_owners_or_uploader
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'kael-documents'
    and cardinality(storage.foldername(name)) = 2
    and storage.filename(name) ~*
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(csv|xls|xlsx|xlsm)$'
    and case
      when (storage.foldername(name))[1] ~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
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
  'Metadata for imported CSV/XLS/XLSX/XLSM originals in the private kael-documents bucket. SHA-256 is unique per organization to prevent duplicate imports.';
