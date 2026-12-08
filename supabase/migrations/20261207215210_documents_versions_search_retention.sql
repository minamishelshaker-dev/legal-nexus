
alter table public.documents add constraint documents_org_id_unique unique (organization_id, id);

alter table public.documents
  add column if not exists current_version integer not null default 1,
  add column if not exists description text check (description is null or length(description) <= 2000),
  add column if not exists tags text[] not null default '{}' check (cardinality(tags) <= 20),
  add column if not exists content_text text check (content_text is null or length(content_text) <= 500000),
  add column if not exists retention_until date,
  add column if not exists legal_hold boolean not null default false,
  add column if not exists legal_hold_reason text check (legal_hold_reason is null or length(legal_hold_reason) <= 500),
  add column if not exists search_vector tsvector;

create or replace function private.documents_search_vector()
returns trigger language plpgsql set search_path = ''
as $f$
begin
  new.search_vector := to_tsvector('simple'::regconfig,
    coalesce(new.title, '') || ' ' || coalesce(new.description, '') || ' ' || coalesce(array_to_string(new.tags, ' '), '') || ' ' || coalesce(new.content_text, ''));
  return new;
end;
$f$;
revoke all on function private.documents_search_vector() from public, anon, authenticated;
create trigger trg_documents_search_vector before insert or update of title, description, tags, content_text on public.documents
for each row execute function private.documents_search_vector();
update public.documents set search_vector = to_tsvector('simple'::regconfig, coalesce(title, '') || ' ' || coalesce(description, '') || ' ' || coalesce(array_to_string(tags, ' '), '') || ' ' || coalesce(content_text, ''));
create index idx_documents_search on public.documents using gin (search_vector);
create index idx_documents_retention on public.documents (organization_id, retention_until) where retention_until is not null;

create table public.document_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  document_id uuid not null,
  version_no integer not null check (version_no > 0),
  storage_key text not null unique,
  file_name text not null check (length(btrim(file_name)) between 1 and 255),
  mime_type text,
  file_size_bytes bigint check (file_size_bytes is null or (file_size_bytes > 0 and file_size_bytes <= 52428800)),
  sha256_hex text check (sha256_hex is null or sha256_hex ~ '^[0-9a-f]{64}$'),
  note text check (note is null or length(note) <= 500),
  uploaded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint document_versions_unique unique (document_id, version_no),
  constraint document_versions_doc_fk foreign key (organization_id, document_id) references public.documents(organization_id, id) on delete cascade
);
create index idx_document_versions_doc on public.document_versions(organization_id, document_id, version_no desc);
create index idx_document_versions_uploaded_by on public.document_versions(uploaded_by);

insert into public.document_versions(organization_id, document_id, version_no, storage_key, file_name, mime_type, file_size_bytes, uploaded_by, created_at)
select d.organization_id, d.id, 1, d.storage_key, coalesce(nullif(split_part(d.storage_key, '/', 3), ''), d.title), d.mime_type, d.file_size_bytes, d.uploaded_by, d.created_at
from public.documents d;

create table public.document_retention_policies (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  classification text not null check (classification in ('public','internal','confidential','restricted','highly_restricted')),
  retention_years integer not null check (retention_years between 1 and 50),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (organization_id, classification)
);
create index idx_doc_retention_policies_updated_by on public.document_retention_policies(updated_by);

alter table public.document_versions enable row level security;
alter table public.document_retention_policies enable row level security;
revoke all on public.document_versions, public.document_retention_policies from public, anon, authenticated;
grant select on public.document_versions to authenticated;
grant select, insert, update, delete on public.document_retention_policies to authenticated;

create policy "members read versions of visible documents" on public.document_versions for select to authenticated
  using (exists (select 1 from public.documents d where d.id = document_id and d.organization_id = organization_id));
create policy "legal roles read retention policies" on public.document_retention_policies for select to authenticated
  using (private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer']));
create policy "legal managers set retention policies" on public.document_retention_policies for insert to authenticated
  with check (updated_by = (select auth.uid()) and private.has_org_role(organization_id, array['owner','admin','legal_manager']));
create policy "legal managers change retention policies" on public.document_retention_policies for update to authenticated
  using (private.has_org_role(organization_id, array['owner','admin','legal_manager']))
  with check (private.has_org_role(organization_id, array['owner','admin','legal_manager']));
create policy "legal managers remove retention policies" on public.document_retention_policies for delete to authenticated
  using (private.has_org_role(organization_id, array['owner','admin','legal_manager']));

create or replace function private.apply_document_retention()
returns trigger language plpgsql security definer set search_path = ''
as $f$
declare v_years integer;
begin
  if new.retention_until is null then
    select retention_years into v_years from public.document_retention_policies
    where organization_id = new.organization_id and classification = new.classification;
    if v_years is not null then new.retention_until := current_date + (v_years * 365); end if;
  end if;
  return new;
end;
$f$;
revoke all on function private.apply_document_retention() from public, anon, authenticated;
create trigger trg_apply_document_retention before insert on public.documents for each row execute function private.apply_document_retention();

create or replace function private.guard_document_delete()
returns trigger language plpgsql security definer set search_path = ''
as $f$
begin
  if old.legal_hold then
    raise exception 'This document is under legal hold and cannot be deleted' using errcode = '23514';
  end if;
  if old.retention_until is not null and old.retention_until > current_date then
    raise exception 'This document must be retained until % and cannot be deleted', old.retention_until using errcode = '23514';
  end if;
  return old;
end;
$f$;
revoke all on function private.guard_document_delete() from public, anon, authenticated;
create trigger trg_guard_document_delete before delete on public.documents for each row execute function private.guard_document_delete();

create or replace function private.add_document_version(
  p_document uuid, p_path text, p_name text, p_mime text, p_size bigint, p_sha256 text, p_note text default null
) returns integer language plpgsql security definer set search_path = ''
as $f$
declare v uuid := auth.uid(); d public.documents%rowtype; v_next integer;
begin
  if v is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  select * into d from public.documents where id = p_document for update;
  if not found or not private.is_org_member(d.organization_id) then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  if not (d.uploaded_by = v or private.has_legal_sensitive_role(d.organization_id)) then
    raise exception 'Only the uploader or legal roles can add a version' using errcode = '42501';
  end if;
  if d.classification not in ('public','internal') and not private.has_legal_sensitive_role(d.organization_id) then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  if left(coalesce(p_path, ''), length(d.organization_id::text || '/' || d.id::text || '/')) <> d.organization_id::text || '/' || d.id::text || '/' then
    raise exception 'The file must be stored under the document folder' using errcode = '23514';
  end if;
  if p_mime is not null and p_mime not in ('application/pdf','image/jpeg','image/png','text/plain','text/csv','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation') then
    raise exception 'Unsupported file type' using errcode = '23514';
  end if;
  if p_size is null or p_size <= 0 or p_size > 52428800 then raise exception 'File must be between 1 byte and 50 MB' using errcode = '23514'; end if;
  select coalesce(max(version_no), 0) + 1 into v_next from public.document_versions where document_id = p_document;
  insert into public.document_versions(organization_id, document_id, version_no, storage_key, file_name, mime_type, file_size_bytes, sha256_hex, note, uploaded_by)
  values (d.organization_id, p_document, v_next, p_path, btrim(p_name), p_mime, p_size, lower(p_sha256), nullif(btrim(coalesce(p_note, '')), ''), v);
  update public.documents set current_version = v_next where id = p_document;
  insert into public.audit_events(organization_id, actor_user_id, action, resource_type, resource_id, metadata)
  values (d.organization_id, v, 'document.version_added', 'document', p_document::text, jsonb_build_object('version', v_next, 'classification', d.classification));
  return v_next;
end;
$f$;

create or replace function private.update_document_metadata(p_document uuid, p_description text, p_tags text[], p_content_text text)
returns void language plpgsql security definer set search_path = ''
as $f$
declare v uuid := auth.uid(); d public.documents%rowtype; v_tags text[];
begin
  if v is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  select * into d from public.documents where id = p_document for update;
  if not found or not private.is_org_member(d.organization_id) then raise exception 'Document not found' using errcode = 'P0002'; end if;
  if not (d.uploaded_by = v or private.has_legal_sensitive_role(d.organization_id)) then
    raise exception 'Only the uploader or legal roles can edit document details' using errcode = '42501';
  end if;
  if d.classification not in ('public','internal') and not private.has_legal_sensitive_role(d.organization_id) then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  select coalesce(array_agg(distinct lower(btrim(x))) filter (where length(btrim(x)) between 1 and 40), '{}') into v_tags from unnest(coalesce(p_tags, '{}')) x;
  update public.documents
  set description = nullif(btrim(coalesce(p_description, '')), ''),
      tags = v_tags[1:20],
      content_text = nullif(btrim(coalesce(p_content_text, '')), '')
  where id = p_document;
end;
$f$;

create or replace function private.set_document_retention(p_document uuid, p_retention_until date, p_legal_hold boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = ''
as $f$
declare v uuid := auth.uid(); d public.documents%rowtype;
begin
  if v is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  select * into d from public.documents where id = p_document for update;
  if not found or not private.has_org_role(d.organization_id, array['owner','admin','legal_manager']) then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  if p_retention_until is not null and d.retention_until is not null and d.retention_until > current_date and p_retention_until < d.retention_until then
    raise exception 'A retention period can only be extended, not shortened' using errcode = '22023';
  end if;
  if coalesce(p_legal_hold, false) and length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'A reason is required to place a legal hold' using errcode = '22023';
  end if;
  update public.documents
  set retention_until = coalesce(p_retention_until, retention_until),
      legal_hold = coalesce(p_legal_hold, false),
      legal_hold_reason = case when coalesce(p_legal_hold, false) then btrim(p_reason) else null end
  where id = p_document;
  insert into public.audit_events(organization_id, actor_user_id, action, resource_type, resource_id, metadata)
  values (d.organization_id, v, 'document.retention_changed', 'document', p_document::text,
          jsonb_build_object('retention_until', p_retention_until, 'legal_hold', coalesce(p_legal_hold, false), 'was_on_hold', d.legal_hold));
end;
$f$;

create or replace function public.search_documents(p_org uuid, p_query text default null, p_limit integer default 25)
returns table(id uuid, title text, classification text, current_version integer, created_at timestamptz, snippet text, rank real)
language plpgsql stable security invoker set search_path = ''
as $f$
declare q tsquery; v_q text := nullif(btrim(coalesce(p_query, '')), '');
begin
  if v_q is null then
    return query
      select d.id, d.title, d.classification::text, d.current_version, d.created_at, null::text, 0::real
      from public.documents d where d.organization_id = p_org order by d.created_at desc limit least(greatest(coalesce(p_limit, 25), 1), 100);
    return;
  end if;
  q := websearch_to_tsquery('simple'::regconfig, v_q);
  return query
    select d.id, d.title, d.classification::text, d.current_version, d.created_at,
           ts_headline('simple'::regconfig, coalesce(nullif(d.content_text, ''), d.description, d.title), q, 'MaxWords=26,MinWords=8,StartSel=<<,StopSel=>>'),
           ts_rank(d.search_vector, q)
    from public.documents d
    where d.organization_id = p_org
      and (d.search_vector @@ q or d.title ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%')
    order by ts_rank(d.search_vector, q) desc, d.created_at desc
    limit least(greatest(coalesce(p_limit, 25), 1), 100);
end;
$f$;

revoke all on function private.add_document_version(uuid, text, text, text, bigint, text, text) from public, anon;
revoke all on function private.update_document_metadata(uuid, text, text[], text) from public, anon;
revoke all on function private.set_document_retention(uuid, date, boolean, text) from public, anon;
grant execute on function private.add_document_version(uuid, text, text, text, bigint, text, text) to authenticated;
grant execute on function private.update_document_metadata(uuid, text, text[], text) to authenticated;
grant execute on function private.set_document_retention(uuid, date, boolean, text) to authenticated;
create or replace function public.add_document_version(p_document uuid, p_path text, p_name text, p_mime text, p_size bigint, p_sha256 text, p_note text default null)
returns integer language sql security invoker set search_path = '' as $f$ select private.add_document_version(p_document, p_path, p_name, p_mime, p_size, p_sha256, p_note); $f$;
create or replace function public.update_document_metadata(p_document uuid, p_description text, p_tags text[], p_content_text text)
returns void language sql security invoker set search_path = '' as $f$ select private.update_document_metadata(p_document, p_description, p_tags, p_content_text); $f$;
create or replace function public.set_document_retention(p_document uuid, p_retention_until date, p_legal_hold boolean, p_reason text default null)
returns void language sql security invoker set search_path = '' as $f$ select private.set_document_retention(p_document, p_retention_until, p_legal_hold, p_reason); $f$;
revoke all on function public.add_document_version(uuid, text, text, text, bigint, text, text) from public, anon;
revoke all on function public.update_document_metadata(uuid, text, text[], text) from public, anon;
revoke all on function public.set_document_retention(uuid, date, boolean, text) from public, anon;
revoke all on function public.search_documents(uuid, text, integer) from public, anon;
grant execute on function public.add_document_version(uuid, text, text, text, bigint, text, text) to authenticated;
grant execute on function public.update_document_metadata(uuid, text, text[], text) to authenticated;
grant execute on function public.set_document_retention(uuid, date, boolean, text) to authenticated;
grant execute on function public.search_documents(uuid, text, integer) to authenticated;

create or replace function private.can_upload_document_version(target_path text)
returns boolean language plpgsql stable security definer set search_path = ''
as $f$
declare v_org text := split_part(target_path, '/', 1); v_doc text := split_part(target_path, '/', 2);
begin
  if auth.uid() is null or array_length(storage.foldername(target_path), 1) <> 2 or nullif(split_part(target_path, '/', 3), '') is null
     or v_org !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     or v_doc !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    return false;
  end if;
  return exists (
    select 1 from public.documents d
    where d.id = v_doc::uuid and d.organization_id = v_org::uuid and private.is_org_member(d.organization_id)
      and (d.uploaded_by = auth.uid() or private.has_legal_sensitive_role(d.organization_id))
      and (d.classification in ('public','internal') or private.has_legal_sensitive_role(d.organization_id))
  );
end;
$f$;
revoke all on function private.can_upload_document_version(text) from public, anon;
grant execute on function private.can_upload_document_version(text) to authenticated;

create or replace function private.can_read_document_version(target_path text)
returns boolean language sql stable security definer set search_path = ''
as $f$
  select auth.uid() is not null and exists (
    select 1 from public.document_versions v join public.documents d on d.id = v.document_id
    where v.storage_key = target_path and private.is_org_member(v.organization_id)
      and (d.classification in ('public','internal') or private.has_legal_sensitive_role(v.organization_id))
  );
$f$;
revoke all on function private.can_read_document_version(text) from public, anon;
grant execute on function private.can_read_document_version(text) to authenticated;

create policy "document_version_upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'organization-documents-private' and private.can_upload_document_version(name));
create policy "document_version_read" on storage.objects for select to authenticated
  using (bucket_id = 'organization-documents-private' and private.can_read_document_version(name));
