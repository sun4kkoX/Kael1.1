-- Cover the composite foreign key from legal acceptance events to
-- the version registry. This avoids full scans during referenced-version
-- maintenance and keeps the private audit tables efficient as they grow.
create index if not exists legal_acceptance_events_document_version_idx
  on private.legal_acceptance_events (document_type, document_version);
