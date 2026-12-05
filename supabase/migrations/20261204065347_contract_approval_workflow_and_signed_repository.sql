
create table public.contract_approvals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  contract_id uuid not null,
  step_no integer not null check (step_no > 0),
  draft_version integer not null check (draft_version > 0),
  approver_user_id uuid references auth.users(id),
  approver_role text check (approver_role in ('owner','admin','legal_manager','lawyer','contract_manager')),
  status text not null default 'pending' check (status in ('pending','approved','rejected','skipped')),
  decision_note text check (decision_note is null or length(decision_note) <= 1000),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint contract_approvals_approver_present check (approver_user_id is not null or approver_role is not null),
  constraint contract_approvals_unique_step unique (contract_id, draft_version, step_no),
  constraint contract_approvals_contract_fk foreign key (organization_id, contract_id) references public.contracts(organization_id, id) on delete cascade
);
create index idx_contract_approvals_contract on public.contract_approvals(organization_id, contract_id, draft_version, step_no);
create index idx_contract_approvals_approver on public.contract_approvals(approver_user_id, status);
create index idx_contract_approvals_created_by on public.contract_approvals(created_by);
create index idx_contract_approvals_decided_by on public.contract_approvals(decided_by);

create table public.contract_signed_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  contract_id uuid not null,
  storage_path text not null unique,
  file_name text not null check (length(btrim(file_name)) between 1 and 255 and file_name !~ '[/\\[:cntrl:]]'),
  mime_type text not null,
  file_size_bytes bigint not null check (file_size_bytes > 0 and file_size_bytes <= 52428800),
  sha256_hex text check (sha256_hex is null or sha256_hex ~ '^[0-9a-f]{64}$'),
  signed_on date not null,
  signers text check (signers is null or length(signers) <= 1000),
  uploaded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint contract_signed_files_contract_fk foreign key (organization_id, contract_id) references public.contracts(organization_id, id) on delete cascade
);
create index idx_contract_signed_files_contract on public.contract_signed_files(organization_id, contract_id, created_at desc);
create index idx_contract_signed_files_uploaded_by on public.contract_signed_files(uploaded_by);

alter table public.contract_approvals enable row level security;
alter table public.contract_signed_files enable row level security;
revoke all on public.contract_approvals, public.contract_signed_files from public, anon, authenticated;
grant select on public.contract_approvals, public.contract_signed_files to authenticated;
create policy "contract roles read approvals" on public.contract_approvals for select to authenticated
  using (private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer','contract_manager']));
create policy "contract roles read signed files" on public.contract_signed_files for select to authenticated
  using (private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer','contract_manager']));

-- Drafts are locked once a contract leaves the draft status (review, approved, signed...).
create or replace function private.save_contract_draft(p_contract uuid, p_body text, p_note text default null)
returns integer
language plpgsql security definer set search_path = ''
as $f$
declare v uuid := auth.uid(); c public.contracts%rowtype; v_next integer;
begin
  if v is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  select * into c from public.contracts where id = p_contract;
  if not found then raise exception 'Contract not found' using errcode = 'P0002'; end if;
  if not private.has_org_role(c.organization_id, array['owner','admin','legal_manager','lawyer','contract_manager']) then
    raise exception 'Only legal and contract roles can edit drafts' using errcode = '42501';
  end if;
  if c.status <> 'draft' then
    raise exception 'Drafts can only be edited while the contract is a draft (current status: %)', c.status using errcode = '22023';
  end if;
  if length(coalesce(p_body, '')) < 1 or length(p_body) > 200000 then
    raise exception 'Draft text must be between 1 and 200000 characters' using errcode = '22023';
  end if;
  perform 1 from public.contracts where id = p_contract for update;
  select coalesce(max(version_no), 0) + 1 into v_next from public.contract_drafts where contract_id = p_contract;
  insert into public.contract_drafts(organization_id, contract_id, version_no, body, note, created_by, template_id)
  values (c.organization_id, p_contract, v_next, p_body, nullif(btrim(coalesce(p_note, '')), ''), v,
          (select template_id from public.contract_drafts where contract_id = p_contract order by version_no limit 1));
  insert into public.audit_events(organization_id, actor_user_id, action, resource_type, resource_id, metadata)
  values (c.organization_id, v, 'contract.draft_saved', 'contract', p_contract::text, jsonb_build_object('version', v_next));
  return v_next;
end;
$f$;

create or replace function private.notify_contract_step(p_org uuid, p_contract uuid, p_title text, p_user uuid, p_role text, p_dedupe text)
returns void language plpgsql security definer set search_path = ''
as $f$
declare r uuid;
begin
  if p_user is not null then
    perform private.notify(p_org, p_user, 'approval_required', p_title, '{}'::jsonb, '/workspace/contracts/' || p_contract::text, 'contract', p_contract, p_dedupe);
  elsif p_role is not null then
    for r in select m.user_id from public.organization_memberships m where m.organization_id = p_org and m.status = 'active' and m.membership_role = p_role
    loop
      perform private.notify(p_org, r, 'approval_required', p_title, '{}'::jsonb, '/workspace/contracts/' || p_contract::text, 'contract', p_contract, p_dedupe);
    end loop;
  end if;
end;
$f$;
revoke all on function private.notify_contract_step(uuid, uuid, text, uuid, text, text) from public, anon, authenticated;

create or replace function private.submit_contract_for_review(p_contract uuid, p_steps jsonb)
returns integer language plpgsql security definer set search_path = ''
as $f$
declare
  v uuid := auth.uid(); c public.contracts%rowtype; v_ver integer; i integer := 0; s jsonb; v_user uuid; v_role text; first_user uuid; first_role text;
begin
  if v is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  select * into c from public.contracts where id = p_contract for update;
  if not found then raise exception 'Contract not found' using errcode = 'P0002'; end if;
  if not private.has_org_role(c.organization_id, array['owner','admin','legal_manager','lawyer','contract_manager']) then
    raise exception 'Only legal and contract roles can submit a contract for review' using errcode = '42501';
  end if;
  if c.status <> 'draft' then raise exception 'Only a draft contract can be submitted (status: %)', c.status using errcode = '22023'; end if;
  select max(version_no) into v_ver from public.contract_drafts where contract_id = p_contract;
  if v_ver is null then raise exception 'Create a draft text before submitting for review' using errcode = '22023'; end if;
  if jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) not between 1 and 6 then
    raise exception 'Provide between 1 and 6 approval steps' using errcode = '22023';
  end if;
  for s in select * from jsonb_array_elements(p_steps) loop
    i := i + 1;
    v_user := nullif(s->>'user_id', '')::uuid;
    v_role := nullif(s->>'role', '');
    if v_user is null and v_role is null then raise exception 'Each step needs an approver user or role' using errcode = '22023'; end if;
    if v_role is not null and v_role not in ('owner','admin','legal_manager','lawyer','contract_manager') then
      raise exception 'Invalid approver role' using errcode = '22023';
    end if;
    if v_user is not null and not exists (select 1 from public.organization_memberships m where m.organization_id = c.organization_id and m.user_id = v_user and m.status = 'active') then
      raise exception 'Approver must be an active member of this organization' using errcode = '22023';
    end if;
    insert into public.contract_approvals(organization_id, contract_id, step_no, draft_version, approver_user_id, approver_role, created_by)
    values (c.organization_id, p_contract, i, v_ver, v_user, case when v_user is null then v_role else null end, v);
    if i = 1 then first_user := v_user; first_role := case when v_user is null then v_role else null end; end if;
  end loop;
  update public.contracts set status = 'in_review' where id = p_contract;
  perform private.notify_contract_step(c.organization_id, p_contract, c.title, first_user, first_role, 'cappr:' || p_contract::text || ':' || v_ver::text || ':1');
  insert into public.audit_events(organization_id, actor_user_id, action, resource_type, resource_id, metadata)
  values (c.organization_id, v, 'contract.submitted_for_review', 'contract', p_contract::text, jsonb_build_object('draft_version', v_ver, 'steps', i));
  return v_ver;
end;
$f$;

create or replace function private.decide_contract_approval(p_approval uuid, p_decision text, p_note text default null)
returns void language plpgsql security definer set search_path = ''
as $f$
declare
  v uuid := auth.uid(); a public.contract_approvals%rowtype; c public.contracts%rowtype; v_latest integer; nxt public.contract_approvals%rowtype;
begin
  if v is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  if p_decision not in ('approved','rejected') then raise exception 'Invalid decision' using errcode = '22023'; end if;
  select * into a from public.contract_approvals where id = p_approval for update;
  -- Do not reveal whether a step exists in another organization.
  if not found or not private.has_org_role(a.organization_id, array['owner','admin','legal_manager','lawyer','contract_manager']) then
    raise exception 'Approval step not found' using errcode = 'P0002';
  end if;
  select * into c from public.contracts where id = a.contract_id for update;
  if a.status <> 'pending' then raise exception 'This step was already decided' using errcode = '22023'; end if;
  if c.status <> 'in_review' then raise exception 'The contract is not under review' using errcode = '22023'; end if;
  select max(version_no) into v_latest from public.contract_drafts where contract_id = a.contract_id;
  if a.draft_version is distinct from v_latest then raise exception 'This approval refers to an older draft version' using errcode = '22023'; end if;
  if not (
    a.approver_user_id = v
    or (a.approver_role is not null and private.has_org_role(a.organization_id, array[a.approver_role]))
    or private.has_org_role(a.organization_id, array['owner','admin'])
  ) then raise exception 'You are not an approver for this step' using errcode = '42501'; end if;
  if exists (select 1 from public.contract_approvals p where p.contract_id = a.contract_id and p.draft_version = a.draft_version and p.step_no < a.step_no and p.status not in ('approved','skipped')) then
    raise exception 'Earlier approval steps must be completed first' using errcode = '22023';
  end if;
  if p_decision = 'rejected' and length(btrim(coalesce(p_note, ''))) < 3 then
    raise exception 'A reason is required to reject' using errcode = '22023';
  end if;

  update public.contract_approvals set status = p_decision, decision_note = nullif(btrim(coalesce(p_note, '')), ''), decided_by = v, decided_at = now() where id = a.id;

  if p_decision = 'rejected' then
    update public.contract_approvals set status = 'skipped' where contract_id = a.contract_id and draft_version = a.draft_version and status = 'pending';
    update public.contracts set status = 'draft' where id = a.contract_id;
    if c.responsible_user_id is not null and c.responsible_user_id is distinct from v then
      perform private.notify(a.organization_id, c.responsible_user_id, 'approval_decided', c.title, jsonb_build_object('decision', 'rejected'), '/workspace/contracts/' || c.id::text, 'contract', c.id, null);
    end if;
  else
    select * into nxt from public.contract_approvals p where p.contract_id = a.contract_id and p.draft_version = a.draft_version and p.status = 'pending' order by p.step_no limit 1;
    if found then
      perform private.notify_contract_step(a.organization_id, c.id, c.title, nxt.approver_user_id, nxt.approver_role, 'cappr:' || c.id::text || ':' || a.draft_version::text || ':' || nxt.step_no::text);
    else
      update public.contracts set status = 'approved' where id = a.contract_id;
      if c.responsible_user_id is not null and c.responsible_user_id is distinct from v then
        perform private.notify(a.organization_id, c.responsible_user_id, 'approval_decided', c.title, jsonb_build_object('decision', 'approved'), '/workspace/contracts/' || c.id::text, 'contract', c.id, null);
      end if;
    end if;
  end if;
  insert into public.audit_events(organization_id, actor_user_id, action, resource_type, resource_id, metadata)
  values (a.organization_id, v, 'contract.approval_' || p_decision, 'contract', a.contract_id::text, jsonb_build_object('step', a.step_no, 'draft_version', a.draft_version));
end;
$f$;

create or replace function private.register_signed_contract(
  p_contract uuid, p_path text, p_name text, p_mime text, p_size bigint, p_sha256 text, p_signed_on date, p_signers text default null
) returns uuid language plpgsql security definer set search_path = ''
as $f$
declare v uuid := auth.uid(); c public.contracts%rowtype; v_id uuid;
begin
  if v is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  select * into c from public.contracts where id = p_contract for update;
  if not found then raise exception 'Contract not found' using errcode = 'P0002'; end if;
  if not private.has_org_role(c.organization_id, array['owner','admin','legal_manager','lawyer','contract_manager']) then
    raise exception 'Only legal and contract roles can register a signed copy' using errcode = '42501';
  end if;
  if c.status not in ('approved','signed','active') then
    raise exception 'A signed copy can only be registered after approval (status: %)', c.status using errcode = '22023';
  end if;
  if left(coalesce(p_path, ''), length(c.organization_id::text || '/' || c.id::text || '/')) <> c.organization_id::text || '/' || c.id::text || '/' then
    raise exception 'The file must be stored under the contract folder' using errcode = '23514';
  end if;
  if p_mime not in ('application/pdf','image/jpeg','image/png','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document') then
    raise exception 'Unsupported file type' using errcode = '23514';
  end if;
  if p_signed_on is null or p_signed_on > current_date then raise exception 'The signing date cannot be in the future' using errcode = '22023'; end if;
  insert into public.contract_signed_files(organization_id, contract_id, storage_path, file_name, mime_type, file_size_bytes, sha256_hex, signed_on, signers, uploaded_by)
  values (c.organization_id, p_contract, p_path, btrim(p_name), p_mime, p_size, lower(p_sha256), p_signed_on, nullif(btrim(coalesce(p_signers, '')), ''), v)
  returning id into v_id;
  if c.status = 'approved' then
    update public.contracts set status = 'signed' where id = p_contract;
  end if;
  insert into public.audit_events(organization_id, actor_user_id, action, resource_type, resource_id, metadata)
  values (c.organization_id, v, 'contract.signed_copy_registered', 'contract', p_contract::text, jsonb_build_object('file_id', v_id, 'signed_on', p_signed_on));
  return v_id;
end;
$f$;

revoke all on function private.save_contract_draft(uuid, text, text) from public, anon;
grant execute on function private.save_contract_draft(uuid, text, text) to authenticated;
revoke all on function private.submit_contract_for_review(uuid, jsonb) from public, anon;
grant execute on function private.submit_contract_for_review(uuid, jsonb) to authenticated;
revoke all on function private.decide_contract_approval(uuid, text, text) from public, anon;
grant execute on function private.decide_contract_approval(uuid, text, text) to authenticated;
revoke all on function private.register_signed_contract(uuid, text, text, text, bigint, text, date, text) from public, anon;
grant execute on function private.register_signed_contract(uuid, text, text, text, bigint, text, date, text) to authenticated;

create or replace function public.submit_contract_for_review(p_contract uuid, p_steps jsonb)
returns integer language sql security invoker set search_path = '' as $f$ select private.submit_contract_for_review(p_contract, p_steps); $f$;
create or replace function public.decide_contract_approval(p_approval uuid, p_decision text, p_note text default null)
returns void language sql security invoker set search_path = '' as $f$ select private.decide_contract_approval(p_approval, p_decision, p_note); $f$;
create or replace function public.register_signed_contract(p_contract uuid, p_path text, p_name text, p_mime text, p_size bigint, p_sha256 text, p_signed_on date, p_signers text default null)
returns uuid language sql security invoker set search_path = '' as $f$ select private.register_signed_contract(p_contract, p_path, p_name, p_mime, p_size, p_sha256, p_signed_on, p_signers); $f$;
revoke all on function public.submit_contract_for_review(uuid, jsonb) from public, anon;
revoke all on function public.decide_contract_approval(uuid, text, text) from public, anon;
revoke all on function public.register_signed_contract(uuid, text, text, text, bigint, text, date, text) from public, anon;
grant execute on function public.submit_contract_for_review(uuid, jsonb) to authenticated;
grant execute on function public.decide_contract_approval(uuid, text, text) to authenticated;
grant execute on function public.register_signed_contract(uuid, text, text, text, bigint, text, date, text) to authenticated;

-- Private storage for signed copies, scoped as <organization>/<contract>/<file>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('contract-signed-private', 'contract-signed-private', false, 52428800,
  array['application/pdf','image/jpeg','image/png','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.can_access_contract_storage_path(p_org text, p_contract text)
returns boolean language plpgsql stable security definer set search_path = ''
as $f$
begin
  if auth.uid() is null or p_org is null or p_contract is null
     or p_org !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     or p_contract !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    return false;
  end if;
  return private.has_org_role(p_org::uuid, array['owner','admin','legal_manager','lawyer','contract_manager'])
    and exists (select 1 from public.contracts c where c.id = p_contract::uuid and c.organization_id = p_org::uuid);
end;
$f$;
revoke all on function private.can_access_contract_storage_path(text, text) from public, anon;
grant execute on function private.can_access_contract_storage_path(text, text) to authenticated;

create policy "contract_signed_upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'contract-signed-private' and array_length(storage.foldername(name), 1) = 2
    and private.can_access_contract_storage_path((storage.foldername(name))[1], (storage.foldername(name))[2]));
create policy "contract_signed_download" on storage.objects for select to authenticated
  using (bucket_id = 'contract-signed-private' and array_length(storage.foldername(name), 1) = 2
    and private.can_access_contract_storage_path((storage.foldername(name))[1], (storage.foldername(name))[2]));
