
create table public.matter_parties (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  matter_id uuid not null,
  party_role text not null check (party_role in ('plaintiff','defendant','third_party','witness','expert','authority','counterparty','other')),
  entity_type text not null default 'person' check (entity_type in ('person','company','authority')),
  name text not null check (length(btrim(name)) between 2 and 200),
  contact text check (contact is null or length(contact) <= 300),
  counsel_name text check (counsel_name is null or length(counsel_name) <= 200),
  notes text check (notes is null or length(notes) <= 2000),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint matter_parties_matter_same_org_fk foreign key (organization_id, matter_id)
    references public.legal_matters(organization_id, id) on delete cascade
);
create index idx_matter_parties_matter on public.matter_parties(organization_id, matter_id);
create index idx_matter_parties_created_by on public.matter_parties(created_by);

create table public.matter_stages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  matter_id uuid not null,
  stage text not null check (stage in ('pre_litigation','filing','first_instance','appeal','cassation','execution','settlement','closed')),
  started_on date not null,
  ended_on date,
  outcome text check (outcome is null or length(outcome) <= 1000),
  notes text check (notes is null or length(notes) <= 2000),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint matter_stages_dates check (ended_on is null or ended_on >= started_on),
  constraint matter_stages_matter_same_org_fk foreign key (organization_id, matter_id)
    references public.legal_matters(organization_id, id) on delete cascade
);
create index idx_matter_stages_matter on public.matter_stages(organization_id, matter_id, started_on);
create index idx_matter_stages_created_by on public.matter_stages(created_by);
create unique index uq_matter_stages_one_open on public.matter_stages(matter_id) where ended_on is null;

create table public.matter_tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  matter_id uuid not null,
  title text not null check (length(btrim(title)) between 2 and 200),
  description text check (description is null or length(description) <= 2000),
  assignee_user_id uuid references auth.users(id) on delete set null,
  due_date date,
  priority text not null default 'normal' check (priority in ('low','normal','high','critical')),
  status text not null default 'open' check (status in ('open','in_progress','done','cancelled')),
  completed_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint matter_tasks_matter_same_org_fk foreign key (organization_id, matter_id)
    references public.legal_matters(organization_id, id) on delete cascade
);
create index idx_matter_tasks_matter on public.matter_tasks(organization_id, matter_id, status);
create index idx_matter_tasks_assignee on public.matter_tasks(assignee_user_id);
create index idx_matter_tasks_created_by on public.matter_tasks(created_by);

alter table public.matter_parties enable row level security;
alter table public.matter_stages enable row level security;
alter table public.matter_tasks enable row level security;
revoke all on public.matter_parties, public.matter_stages, public.matter_tasks from public, anon, authenticated;
grant select, insert, update, delete on public.matter_parties, public.matter_tasks to authenticated;
grant select on public.matter_stages to authenticated;

create policy "legal roles read parties" on public.matter_parties for select to authenticated
  using (private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer']));
create policy "legal roles add parties" on public.matter_parties for insert to authenticated
  with check (created_by = (select auth.uid()) and private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer']));
create policy "legal roles edit parties" on public.matter_parties for update to authenticated
  using (private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer']))
  with check (private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer']));
create policy "legal managers delete parties" on public.matter_parties for delete to authenticated
  using (private.has_org_role(organization_id, array['owner','admin','legal_manager']));

create policy "legal roles read stages" on public.matter_stages for select to authenticated
  using (private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer']));

create policy "legal roles read tasks" on public.matter_tasks for select to authenticated
  using (private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer']));
create policy "legal roles add tasks" on public.matter_tasks for insert to authenticated
  with check (created_by = (select auth.uid()) and private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer']));
create policy "legal roles edit tasks" on public.matter_tasks for update to authenticated
  using (private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer']))
  with check (private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer']));
create policy "legal managers delete tasks" on public.matter_tasks for delete to authenticated
  using (private.has_org_role(organization_id, array['owner','admin','legal_manager']));

create or replace function private.guard_matter_child()
returns trigger language plpgsql set search_path = ''
as $f$
begin
  if tg_op = 'UPDATE' then
    if new.organization_id is distinct from old.organization_id
       or new.matter_id is distinct from old.matter_id
       or new.created_by is distinct from old.created_by then
      raise exception 'Ownership cannot be changed' using errcode = '23514';
    end if;
  end if;
  if tg_table_name = 'matter_tasks' then
    new.updated_at := now();
    if new.status = 'done' and (tg_op = 'INSERT' or old.status <> 'done') then new.completed_at := now(); end if;
    if new.status <> 'done' then new.completed_at := null; end if;
  end if;
  return new;
end;
$f$;
revoke all on function private.guard_matter_child() from public, anon, authenticated;
create trigger trg_guard_matter_parties before insert or update on public.matter_parties for each row execute function private.guard_matter_child();
create trigger trg_guard_matter_tasks before insert or update on public.matter_tasks for each row execute function private.guard_matter_child();
create trigger trg_guard_matter_stages before insert or update on public.matter_stages for each row execute function private.guard_matter_child();

create or replace function private.advance_matter_stage(p_matter uuid, p_stage text, p_date date, p_notes text default null, p_outcome text default null)
returns uuid language plpgsql security definer set search_path = ''
as $f$
declare v uuid := auth.uid(); m public.legal_matters%rowtype; cur public.matter_stages%rowtype; v_id uuid;
begin
  if v is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  select * into m from public.legal_matters where id = p_matter;
  if not found then raise exception 'Matter not found' using errcode = 'P0002'; end if;
  if not private.has_org_role(m.organization_id, array['owner','admin','legal_manager','lawyer']) then
    raise exception 'Only legal roles can change a matter stage' using errcode = '42501';
  end if;
  if p_stage not in ('pre_litigation','filing','first_instance','appeal','cassation','execution','settlement','closed') then
    raise exception 'Invalid stage' using errcode = '22023';
  end if;
  if p_date is null or p_date > current_date then
    raise exception 'The stage date cannot be in the future' using errcode = '22023';
  end if;
  select * into cur from public.matter_stages where matter_id = p_matter and ended_on is null for update;
  if found then
    if cur.stage = p_stage then raise exception 'The matter is already in this stage' using errcode = '22023'; end if;
    if p_date < cur.started_on then raise exception 'The new stage cannot start before the current one' using errcode = '22023'; end if;
    update public.matter_stages set ended_on = p_date, outcome = nullif(btrim(coalesce(p_outcome, '')), '') where id = cur.id;
  end if;
  insert into public.matter_stages(organization_id, matter_id, stage, started_on, ended_on, notes, created_by)
  values (m.organization_id, p_matter, p_stage, p_date, case when p_stage = 'closed' then p_date else null end,
          nullif(btrim(coalesce(p_notes, '')), ''), v)
  returning id into v_id;
  if p_stage = 'closed' then
    update public.legal_matters set status = 'closed', closed_at = p_date where id = p_matter and status <> 'closed';
  end if;
  insert into public.audit_events(organization_id, actor_user_id, action, resource_type, resource_id, metadata)
  values (m.organization_id, v, 'matter.stage_changed', 'legal_matter', p_matter::text, jsonb_build_object('stage', p_stage));
  return v_id;
end;
$f$;
revoke all on function private.advance_matter_stage(uuid, text, date, text, text) from public, anon;
grant execute on function private.advance_matter_stage(uuid, text, date, text, text) to authenticated;
create or replace function public.advance_matter_stage(p_matter uuid, p_stage text, p_date date, p_notes text default null, p_outcome text default null)
returns uuid language sql security invoker set search_path = '' as $f$ select private.advance_matter_stage(p_matter, p_stage, p_date, p_notes, p_outcome); $f$;
revoke all on function public.advance_matter_stage(uuid, text, date, text, text) from public, anon;
grant execute on function public.advance_matter_stage(uuid, text, date, text, text) to authenticated;
