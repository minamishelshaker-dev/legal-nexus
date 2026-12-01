
create table public.entity_officers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  entity_id uuid not null,
  person_name text not null check (length(btrim(person_name)) between 2 and 200),
  role text not null check (role in ('chairman','vice_chairman','director','managing_director','manager','secretary','auditor','authorized_signatory','other')),
  appointed_on date,
  ended_on date,
  signing_authority text check (signing_authority is null or signing_authority in ('none','single','joint')),
  signing_limit numeric(16,2) check (signing_limit is null or signing_limit >= 0),
  currency char(3) not null default 'EGP',
  notes text check (notes is null or length(notes) <= 2000),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint entity_officers_dates check (ended_on is null or appointed_on is null or ended_on >= appointed_on),
  constraint entity_officers_entity_fk foreign key (organization_id, entity_id) references public.corporate_entities(organization_id, id) on delete cascade
);
create index idx_entity_officers_entity on public.entity_officers(organization_id, entity_id);
create index idx_entity_officers_created_by on public.entity_officers(created_by);

create table public.entity_shareholders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  entity_id uuid not null,
  holder_name text not null check (length(btrim(holder_name)) between 2 and 200),
  holder_type text not null default 'person' check (holder_type in ('person','company')),
  share_class text check (share_class is null or length(share_class) <= 100),
  shares numeric(18,2) check (shares is null or shares >= 0),
  share_pct numeric(7,4) not null check (share_pct >= 0 and share_pct <= 100),
  notes text check (notes is null or length(notes) <= 2000),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint entity_shareholders_entity_fk foreign key (organization_id, entity_id) references public.corporate_entities(organization_id, id) on delete cascade
);
create index idx_entity_shareholders_entity on public.entity_shareholders(organization_id, entity_id);
create index idx_entity_shareholders_created_by on public.entity_shareholders(created_by);

create table public.entity_licenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  entity_id uuid not null,
  kind text not null check (kind in ('commercial_register','tax_card','license','permit','power_of_attorney','insurance','other')),
  name text not null check (length(btrim(name)) between 2 and 200),
  number text check (number is null or length(number) <= 100),
  issuer text check (issuer is null or length(issuer) <= 200),
  issued_on date,
  expires_on date,
  status text not null default 'active' check (status in ('active','expired','revoked','renewal_in_progress')),
  notes text check (notes is null or length(notes) <= 2000),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint entity_licenses_dates check (expires_on is null or issued_on is null or expires_on >= issued_on),
  constraint entity_licenses_entity_fk foreign key (organization_id, entity_id) references public.corporate_entities(organization_id, id) on delete cascade
);
create index idx_entity_licenses_entity on public.entity_licenses(organization_id, entity_id, expires_on);
create index idx_entity_licenses_created_by on public.entity_licenses(created_by);

create table public.delegation_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  entity_id uuid not null,
  subject text not null check (length(btrim(subject)) between 2 and 200),
  delegate_name text not null check (length(btrim(delegate_name)) between 2 and 200),
  limit_amount numeric(16,2) check (limit_amount is null or limit_amount >= 0),
  currency char(3) not null default 'EGP',
  requires_joint boolean not null default false,
  notes text check (notes is null or length(notes) <= 1000),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint delegation_rules_entity_fk foreign key (organization_id, entity_id) references public.corporate_entities(organization_id, id) on delete cascade
);
create index idx_delegation_rules_entity on public.delegation_rules(organization_id, entity_id);
create index idx_delegation_rules_created_by on public.delegation_rules(created_by);

create table public.board_meetings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  entity_id uuid not null,
  kind text not null default 'board' check (kind in ('board','general_assembly','committee')),
  title text not null check (length(btrim(title)) between 2 and 200),
  scheduled_at timestamptz not null,
  location text check (location is null or length(location) <= 200),
  agenda text check (agenda is null or length(agenda) <= 10000),
  minutes text check (minutes is null or length(minutes) <= 100000),
  status text not null default 'draft' check (status in ('draft','notice_sent','held','minutes_approved','cancelled')),
  minutes_approved_by uuid references auth.users(id),
  minutes_approved_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint board_meetings_entity_fk foreign key (organization_id, entity_id) references public.corporate_entities(organization_id, id) on delete cascade,
  constraint board_meetings_org_id_unique unique (organization_id, id)
);
create index idx_board_meetings_entity on public.board_meetings(organization_id, entity_id, scheduled_at desc);
create index idx_board_meetings_created_by on public.board_meetings(created_by);
create index idx_board_meetings_approved_by on public.board_meetings(minutes_approved_by);

create table public.board_resolutions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  entity_id uuid not null,
  meeting_id uuid,
  number text check (number is null or length(number) <= 60),
  title text not null check (length(btrim(title)) between 2 and 240),
  body text not null check (length(body) between 1 and 20000),
  status text not null default 'proposed' check (status in ('proposed','approved','rejected','superseded')),
  decided_on date,
  decided_by uuid references auth.users(id),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint board_resolutions_entity_fk foreign key (organization_id, entity_id) references public.corporate_entities(organization_id, id) on delete cascade,
  constraint board_resolutions_meeting_fk foreign key (organization_id, meeting_id) references public.board_meetings(organization_id, id) on delete set null (meeting_id)
);
create index idx_board_resolutions_entity on public.board_resolutions(organization_id, entity_id, created_at desc);
create index idx_board_resolutions_meeting on public.board_resolutions(organization_id, meeting_id);
create index idx_board_resolutions_created_by on public.board_resolutions(created_by);
create index idx_board_resolutions_decided_by on public.board_resolutions(decided_by);

-- RLS: legal roles read and write; managers delete/approve
do $$
declare t text;
begin
  foreach t in array array['entity_officers','entity_shareholders','entity_licenses','delegation_rules','board_meetings','board_resolutions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format($p$create policy "legal roles read %1$s" on public.%1$I for select to authenticated using (private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer']))$p$, t);
    execute format($p$create policy "legal roles add %1$s" on public.%1$I for insert to authenticated with check (created_by = (select auth.uid()) and private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer']))$p$, t);
    execute format($p$create policy "legal roles edit %1$s" on public.%1$I for update to authenticated using (private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer'])) with check (private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer']))$p$, t);
    execute format($p$create policy "legal managers delete %1$s" on public.%1$I for delete to authenticated using (private.has_org_role(organization_id, array['owner','admin','legal_manager']))$p$, t);
  end loop;
end $$;

create or replace function private.guard_governance_row()
returns trigger language plpgsql security definer set search_path = ''
as $f$
declare v_manager boolean;
begin
  if tg_op = 'UPDATE' then
    if new.organization_id is distinct from old.organization_id or new.entity_id is distinct from old.entity_id or new.created_by is distinct from old.created_by then
      raise exception 'Ownership cannot be changed' using errcode = '23514';
    end if;
  end if;
  v_manager := private.has_org_role(new.organization_id, array['owner','admin','legal_manager']);

  if tg_table_name = 'board_meetings' then
    new.updated_at := now();
    if tg_op = 'INSERT' and new.status <> 'draft' then
      raise exception 'A new meeting must start as a draft' using errcode = '23514';
    end if;
    if tg_op = 'UPDATE' then
      if old.status = 'minutes_approved' then
        raise exception 'Approved minutes are immutable' using errcode = '23514';
      end if;
      if old.status = 'cancelled' then
        raise exception 'A cancelled meeting cannot be changed' using errcode = '23514';
      end if;
      if new.status is distinct from old.status and not (
           (old.status = 'draft' and new.status in ('notice_sent','cancelled'))
        or (old.status = 'notice_sent' and new.status in ('held','cancelled','draft'))
        or (old.status = 'held' and new.status = 'minutes_approved')) then
        raise exception 'Invalid meeting status change from % to %', old.status, new.status using errcode = '23514';
      end if;
      if new.status = 'minutes_approved' then
        if not v_manager then raise exception 'Only legal managers can approve minutes' using errcode = '42501'; end if;
        if new.minutes is null or length(btrim(new.minutes)) < 10 then raise exception 'Minutes text is required before approval' using errcode = '22023'; end if;
        new.minutes_approved_by := auth.uid();
        new.minutes_approved_at := now();
      end if;
    end if;
  elsif tg_table_name = 'board_resolutions' then
    if tg_op = 'INSERT' and new.status <> 'proposed' then
      raise exception 'A new resolution must start as proposed' using errcode = '23514';
    end if;
    if tg_op = 'UPDATE' then
      if old.status in ('approved','rejected') and (new.title is distinct from old.title or new.body is distinct from old.body
         or new.number is distinct from old.number or new.decided_on is distinct from old.decided_on) then
        raise exception 'Decided resolutions are immutable; create a new resolution to supersede' using errcode = '23514';
      end if;
      if new.status is distinct from old.status then
        if not (old.status = 'proposed' and new.status in ('approved','rejected')
                or old.status = 'approved' and new.status = 'superseded') then
          raise exception 'Invalid resolution status change from % to %', old.status, new.status using errcode = '23514';
        end if;
        if not v_manager then raise exception 'Only legal managers can decide resolutions' using errcode = '42501'; end if;
        if new.status in ('approved','rejected') then
          new.decided_on := coalesce(new.decided_on, current_date);
          new.decided_by := auth.uid();
        end if;
      end if;
    end if;
  end if;
  return new;
end;
$f$;
revoke all on function private.guard_governance_row() from public, anon, authenticated;
create trigger trg_guard_board_meetings before insert or update on public.board_meetings for each row execute function private.guard_governance_row();
create trigger trg_guard_board_resolutions before insert or update on public.board_resolutions for each row execute function private.guard_governance_row();

-- Notifications for governance dates
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'request_created','request_status','request_assigned','approval_required','approval_decided',
  'request_comment','obligation_assigned','obligation_due','obligation_overdue','contract_expiring',
  'investigation_assigned','invitation_accepted','chat_message','event_assigned','event_soon',
  'licence_expiring','meeting_soon','system'
));

create or replace function private.refresh_governance_notifications(p_org uuid)
returns void language plpgsql security definer set search_path = ''
as $f$
declare v uuid := auth.uid(); rec record;
begin
  if v is null or not private.has_org_role(p_org, array['owner','admin','legal_manager','lawyer']) then return; end if;
  for rec in
    select l.id, l.name, l.expires_on, l.entity_id, e.name as entity_name, (l.expires_on < current_date) as expired
    from public.entity_licenses l join public.corporate_entities e on e.id = l.entity_id
    where l.organization_id = p_org and l.status in ('active','renewal_in_progress') and l.expires_on is not null
      and l.expires_on <= current_date + 60
  loop
    perform private.notify(p_org, v, 'licence_expiring', rec.name,
      jsonb_build_object('expires_on', rec.expires_on, 'entity', rec.entity_name, 'expired', rec.expired),
      '/workspace/governance/' || rec.entity_id::text, 'entity_license', rec.id,
      'lic-exp:' || rec.id::text || ':' || case when rec.expired then 'x' else 'w' end);
  end loop;
  for rec in
    select m.id, m.title, m.scheduled_at, m.entity_id
    from public.board_meetings m
    where m.organization_id = p_org and m.status in ('draft','notice_sent')
      and m.scheduled_at >= now() and m.scheduled_at <= now() + interval '3 days'
  loop
    perform private.notify(p_org, v, 'meeting_soon', rec.title, jsonb_build_object('starts_at', rec.scheduled_at),
      '/workspace/governance/' || rec.entity_id::text, 'board_meeting', rec.id, 'mtg-soon:' || rec.id::text);
  end loop;
end;
$f$;
revoke all on function private.refresh_governance_notifications(uuid) from public, anon;
grant execute on function private.refresh_governance_notifications(uuid) to authenticated;
create or replace function public.refresh_governance_notifications(p_org uuid)
returns void language sql security invoker set search_path = '' as $f$ select private.refresh_governance_notifications(p_org); $f$;
revoke all on function public.refresh_governance_notifications(uuid) from public, anon;
grant execute on function public.refresh_governance_notifications(uuid) to authenticated;
