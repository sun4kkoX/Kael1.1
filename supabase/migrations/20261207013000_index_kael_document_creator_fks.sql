-- Index the creator-side foreign keys so lookups and FK maintenance stay bounded.
create index kael_documents_created_by_idx
  on public.kael_documents (created_by);

create index kael_document_versions_created_by_idx
  on public.kael_document_versions (created_by);
