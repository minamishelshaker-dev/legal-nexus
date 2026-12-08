
create or replace function private.create_initial_document_version()
returns trigger language plpgsql security definer set search_path = ''
as $f$
begin
  insert into public.document_versions(organization_id, document_id, version_no, storage_key, file_name, mime_type, file_size_bytes, uploaded_by, created_at)
  values (new.organization_id, new.id, 1, new.storage_key,
          coalesce(nullif(split_part(new.storage_key, '/', 3), ''), new.title), new.mime_type, new.file_size_bytes, new.uploaded_by, new.created_at)
  on conflict do nothing;
  return new;
end;
$f$;
revoke all on function private.create_initial_document_version() from public, anon, authenticated;
create trigger trg_create_initial_document_version after insert on public.documents
for each row execute function private.create_initial_document_version();
