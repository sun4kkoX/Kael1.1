begin;

select plan(1);

select is(
  (
    select count(*)::integer
    from pg_catalog.pg_indexes
    where schemaname = 'private'
      and tablename = 'legal_acceptance_events'
      and indexname = 'legal_acceptance_events_document_version_idx'
  ),
  1,
  'legal acceptance composite foreign key has a covering index'
);

select * from finish();

rollback;
