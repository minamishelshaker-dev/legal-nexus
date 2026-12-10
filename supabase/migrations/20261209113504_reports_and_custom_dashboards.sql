-- Reports & analytics: role-gated aggregate snapshot RPC + saved custom dashboards (widget configs only, no data).

-- 1) Single source of truth for the metric catalog (used by the guard trigger and mirrored in the UI).
create or replace function private.report_metric_keys()
returns text[] language sql immutable set search_path = '' as $$
  select array[
    'requests.kpis','requests.by_status','requests.by_type','requests.by_urgency','requests.by_month',
    'contracts.kpis','contracts.by_status','contracts.by_type','contracts.by_month','contracts.expiry','contracts.value_by_currency',
    'matters.kpis','matters.by_status','matters.by_type','matters.by_priority','matters.by_month',
    'spend.totals','spend.by_month','spend.by_category','spend.by_matter','spend.by_counsel',
    'obligations.kpis','obligations.by_status','obligations.by_type','obligations.by_priority',
    'investigations.kpis','investigations.by_status',
    'governance.kpis','documents.kpis','documents.by_classification'
  ]::text[];
$$;

-- 2) Saved dashboards: configuration only. Data is always produced by the role-gated snapshot RPC.
create table public.report_dashboards (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  owner_user_id uuid not null,
  name text not null check (length(btrim(name)) between 2 and 120),
  description text check (description is null or length(description) <= 500),
  widgets jsonb not null default '[]'::jsonb check (jsonb_typeof(widgets) = 'array'),
  is_shared boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint report_dashboards_org_id_key unique (organization_id, id),
  constraint report_dashboards_owner_member_fk foreign key (organization_id, owner_user_id)
    references public.organization_memberships (organization_id, user_id)
);
create index report_dashboards_org_owner_idx on public.report_dashboards (organization_id, owner_user_id);

alter table public.report_dashboards enable row level security;
revoke all on public.report_dashboards from anon, authenticated;
grant select on public.report_dashboards to authenticated;

create policy "report roles read own or shared dashboards" on public.report_dashboards
  for select to authenticated
  using (
    private.has_org_role(organization_id, array['owner','admin','legal_manager','lawyer','contract_manager'])
    and (owner_user_id = (select auth.uid()) or is_shared)
  );

-- 3) Guard trigger: validates the widget list and freezes ownership.
create or replace function private.guard_report_dashboard()
returns trigger language plpgsql set search_path = '' as $$
declare
  w jsonb;
  keys text[] := private.report_metric_keys();
  seen text[] := '{}';
begin
  if tg_op = 'UPDATE' then
    if new.organization_id <> old.organization_id or new.owner_user_id <> old.owner_user_id then
      raise exception 'Dashboard ownership cannot be changed' using errcode = '42501';
    end if;
  end if;
  if jsonb_array_length(new.widgets) > 24 then
    raise exception 'A dashboard can hold at most 24 widgets' using errcode = '22023';
  end if;
  for w in select value from jsonb_array_elements(new.widgets) loop
    if jsonb_typeof(w) <> 'object' then
      raise exception 'Invalid widget' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_object_keys(w) k where k not in ('id','metric','viz','size')) then
      raise exception 'Invalid widget fields' using errcode = '22023';
    end if;
    if jsonb_typeof(w->'id') is distinct from 'string' or (w->>'id') !~ '^[A-Za-z0-9_-]{1,40}$' then
      raise exception 'Invalid widget id' using errcode = '22023';
    end if;
    if (w->>'id') = any(seen) then
      raise exception 'Duplicate widget id' using errcode = '22023';
    end if;
    seen := seen || (w->>'id');
    if jsonb_typeof(w->'metric') is distinct from 'string' or not ((w->>'metric') = any(keys)) then
      raise exception 'Unknown metric' using errcode = '22023';
    end if;
    if w ? 'viz' and (jsonb_typeof(w->'viz') is distinct from 'string' or (w->>'viz') not in ('auto','bar','donut','table','columns')) then
      raise exception 'Invalid visualization' using errcode = '22023';
    end if;
    if w ? 'size' and (jsonb_typeof(w->'size') is distinct from 'string' or (w->>'size') not in ('half','full')) then
      raise exception 'Invalid widget size' using errcode = '22023';
    end if;
  end loop;
  new.updated_at := now();
  return new;
end;
$$;
create trigger trg_guard_report_dashboard before insert or update on public.report_dashboards
  for each row execute function private.guard_report_dashboard();

-- 4) Aggregate snapshot. Sections are included only when the caller's role may read the underlying records.
create or replace function private.report_snapshot(p_org uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
  v_legal boolean;
  v_mgr boolean;
  v_first date;
  v_last date;
  v_spend jsonb;
begin
  if auth.uid() is null or not private.has_org_role(p_org, array['owner','admin','legal_manager','lawyer','contract_manager']) then
    raise exception 'Reports are not available for your role' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1830 then
    raise exception 'Invalid report period' using errcode = '22023';
  end if;
  v_legal := private.has_org_role(p_org, array['owner','admin','legal_manager','lawyer']);
  v_mgr := private.has_org_role(p_org, array['owner','admin','legal_manager']);
  v_first := date_trunc('month', p_from)::date;
  v_last := date_trunc('month', p_to)::date;

  v := jsonb_build_object('meta', jsonb_build_object('from', p_from, 'to', p_to, 'generated_at', now(), 'legal', v_legal, 'spend', v_mgr));

  -- Contracts (all report roles)
  v := v || jsonb_build_object('contracts', jsonb_build_object(
    'kpis', (select jsonb_build_object(
        'total_in_period', count(*) filter (where created_at::date between p_from and p_to),
        'active_now', count(*) filter (where status in ('signed','active')),
        'expiring_90', count(*) filter (where status in ('signed','active') and end_date between current_date and current_date + 90),
        'past_end_date', count(*) filter (where status in ('signed','active') and end_date < current_date))
      from public.contracts where organization_id = p_org),
    'by_status', (select coalesce(jsonb_agg(jsonb_build_object('key', status, 'count', n) order by n desc, status), '[]'::jsonb)
      from (select status, count(*) n from public.contracts where organization_id = p_org and created_at::date between p_from and p_to group by status) x),
    'by_type', (select coalesce(jsonb_agg(jsonb_build_object('key', k, 'count', n) order by n desc, k), '[]'::jsonb)
      from (select coalesce(nullif(btrim(contract_type), ''), 'other') k, count(*) n from public.contracts where organization_id = p_org and created_at::date between p_from and p_to group by 1) x),
    'by_month', (select coalesce(jsonb_agg(jsonb_build_object('month', g.m, 'count', coalesce(c.n, 0)) order by g.m), '[]'::jsonb)
      from (select d::date m from generate_series(v_first::timestamp, v_last::timestamp, interval '1 month') d) g
      left join (select date_trunc('month', created_at)::date m, count(*) n from public.contracts where organization_id = p_org and created_at::date between p_from and p_to group by 1) c on c.m = g.m),
    'expiry', (select jsonb_build_array(
        jsonb_build_object('key', 'overdue', 'count', count(*) filter (where end_date < current_date)),
        jsonb_build_object('key', 'd30', 'count', count(*) filter (where end_date between current_date and current_date + 30)),
        jsonb_build_object('key', 'd60', 'count', count(*) filter (where end_date between current_date + 31 and current_date + 60)),
        jsonb_build_object('key', 'd90', 'count', count(*) filter (where end_date between current_date + 61 and current_date + 90)))
      from public.contracts where organization_id = p_org and status in ('signed','active') and end_date is not null),
    'value_by_currency', (select coalesce(jsonb_agg(jsonb_build_object('currency', cur, 'total', total, 'count', n) order by total desc), '[]'::jsonb)
      from (select currency_code::text cur, sum(value_amount) total, count(*) n from public.contracts
            where organization_id = p_org and status in ('signed','active') and value_amount is not null and created_at::date between p_from and p_to group by 1) x)
  ));

  -- Obligations (all report roles)
  v := v || jsonb_build_object('obligations', jsonb_build_object(
    'kpis', (select jsonb_build_object(
        'open_now', count(*) filter (where status in ('open','in_progress')),
        'overdue_now', count(*) filter (where status in ('open','in_progress') and due_date < current_date),
        'due_30', count(*) filter (where status in ('open','in_progress') and due_date between current_date and current_date + 30),
        'completed_in_period', count(*) filter (where status = 'completed' and completed_at::date between p_from and p_to))
      from public.obligations where organization_id = p_org),
    'by_status', (select coalesce(jsonb_agg(jsonb_build_object('key', status, 'count', n) order by n desc, status), '[]'::jsonb)
      from (select status, count(*) n from public.obligations where organization_id = p_org and due_date between p_from and p_to group by status) x),
    'by_type', (select coalesce(jsonb_agg(jsonb_build_object('key', obligation_type, 'count', n) order by n desc, obligation_type), '[]'::jsonb)
      from (select obligation_type, count(*) n from public.obligations where organization_id = p_org and due_date between p_from and p_to group by obligation_type) x),
    'by_priority', (select coalesce(jsonb_agg(jsonb_build_object('key', priority, 'count', n) order by n desc, priority), '[]'::jsonb)
      from (select priority, count(*) n from public.obligations where organization_id = p_org and due_date between p_from and p_to group by priority) x)
  ));

  if v_legal then
    -- Legal requests
    v := v || jsonb_build_object('requests', jsonb_build_object(
      'kpis', (select jsonb_build_object(
          'total_in_period', count(*) filter (where created_at::date between p_from and p_to),
          'open_now', count(*) filter (where status not in ('completed','cancelled','rejected')),
          'overdue_now', count(*) filter (where status not in ('completed','cancelled','rejected') and due_at < now()),
          'avg_resolution_days', round((avg(extract(epoch from (completed_at - created_at)) / 86400) filter (where completed_at is not null and completed_at::date between p_from and p_to))::numeric, 1))
        from public.legal_requests where organization_id = p_org),
      'by_status', (select coalesce(jsonb_agg(jsonb_build_object('key', status, 'count', n) order by n desc, status), '[]'::jsonb)
        from (select status, count(*) n from public.legal_requests where organization_id = p_org and created_at::date between p_from and p_to group by status) x),
      'by_type', (select coalesce(jsonb_agg(jsonb_build_object('key', request_type, 'count', n) order by n desc, request_type), '[]'::jsonb)
        from (select request_type, count(*) n from public.legal_requests where organization_id = p_org and created_at::date between p_from and p_to group by request_type) x),
      'by_urgency', (select coalesce(jsonb_agg(jsonb_build_object('key', urgency, 'count', n) order by n desc, urgency), '[]'::jsonb)
        from (select urgency, count(*) n from public.legal_requests where organization_id = p_org and created_at::date between p_from and p_to group by urgency) x),
      'by_month', (select coalesce(jsonb_agg(jsonb_build_object('month', g.m, 'count', coalesce(c.n, 0)) order by g.m), '[]'::jsonb)
        from (select d::date m from generate_series(v_first::timestamp, v_last::timestamp, interval '1 month') d) g
        left join (select date_trunc('month', created_at)::date m, count(*) n from public.legal_requests where organization_id = p_org and created_at::date between p_from and p_to group by 1) c on c.m = g.m)
    ));

    -- Matters
    v := v || jsonb_build_object('matters', jsonb_build_object(
      'kpis', (select jsonb_build_object(
          'opened_in_period', count(*) filter (where opened_at between p_from and p_to),
          'open_now', count(*) filter (where status in ('open','pending','on_hold')),
          'closed_in_period', count(*) filter (where closed_at between p_from and p_to),
          'avg_days_to_close', round((avg(closed_at - opened_at) filter (where closed_at between p_from and p_to))::numeric, 1))
        from public.legal_matters where organization_id = p_org)
        || jsonb_build_object('hearings_30d', (select count(*) from public.matter_events e
             where e.organization_id = p_org and e.status = 'scheduled' and e.event_type = 'hearing' and e.starts_at between now() and now() + interval '30 days')),
      'by_status', (select coalesce(jsonb_agg(jsonb_build_object('key', status, 'count', n) order by n desc, status), '[]'::jsonb)
        from (select status, count(*) n from public.legal_matters where organization_id = p_org and opened_at between p_from and p_to group by status) x),
      'by_type', (select coalesce(jsonb_agg(jsonb_build_object('key', matter_type, 'count', n) order by n desc, matter_type), '[]'::jsonb)
        from (select matter_type, count(*) n from public.legal_matters where organization_id = p_org and opened_at between p_from and p_to group by matter_type) x),
      'by_priority', (select coalesce(jsonb_agg(jsonb_build_object('key', priority, 'count', n) order by n desc, priority), '[]'::jsonb)
        from (select priority, count(*) n from public.legal_matters where organization_id = p_org and opened_at between p_from and p_to group by priority) x),
      'by_month', (select coalesce(jsonb_agg(jsonb_build_object('month', g.m, 'count', coalesce(c.n, 0)) order by g.m), '[]'::jsonb)
        from (select d::date m from generate_series(v_first::timestamp, v_last::timestamp, interval '1 month') d) g
        left join (select date_trunc('month', opened_at)::date m, count(*) n from public.legal_matters where organization_id = p_org and opened_at between p_from and p_to group by 1) c on c.m = g.m)
    ));

    -- Investigations: aggregate counts only, never case details.
    v := v || jsonb_build_object('investigations', jsonb_build_object(
      'kpis', (select jsonb_build_object(
          'opened_in_period', count(*) filter (where reported_at::date between p_from and p_to),
          'open_now', count(*) filter (where status not in ('closed','archived')),
          'decision_pending_now', count(*) filter (where status = 'decision_pending'))
        from public.administrative_investigations where organization_id = p_org)
        || jsonb_build_object('appeals_pending', (select count(*) from public.investigation_appeals a
             join public.administrative_investigations i on i.id = a.investigation_id where i.organization_id = p_org and a.status = 'pending')),
      'by_status', (select coalesce(jsonb_agg(jsonb_build_object('key', status, 'count', n) order by n desc, status), '[]'::jsonb)
        from (select status, count(*) n from public.administrative_investigations where organization_id = p_org and reported_at::date between p_from and p_to group by status) x)
    ));

    -- Governance
    v := v || jsonb_build_object('governance', jsonb_build_object(
      'kpis', jsonb_build_object(
        'entities_active', (select count(*) from public.corporate_entities where organization_id = p_org and status = 'active'),
        'licences_expiring_90', (select count(*) from public.entity_licenses where organization_id = p_org and status = 'active' and expires_on between current_date and current_date + 90),
        'licences_expired', (select count(*) from public.entity_licenses where organization_id = p_org and status = 'active' and expires_on < current_date),
        'meetings_30d', (select count(*) from public.board_meetings where organization_id = p_org and status in ('draft','notice_sent') and scheduled_at between now() and now() + interval '30 days'))
    ));

    -- Documents
    v := v || jsonb_build_object('documents', jsonb_build_object(
      'kpis', (select jsonb_build_object(
          'total', count(*),
          'uploaded_in_period', count(*) filter (where created_at::date between p_from and p_to),
          'legal_hold', count(*) filter (where legal_hold),
          'retention_due_90', count(*) filter (where not legal_hold and retention_until between current_date and current_date + 90))
        from public.documents where organization_id = p_org),
      'by_classification', (select coalesce(jsonb_agg(jsonb_build_object('key', classification, 'count', n) order by n desc, classification), '[]'::jsonb)
        from (select classification, count(*) n from public.documents where organization_id = p_org group by classification) x)
    ));
  end if;

  if v_mgr then
    v_spend := private.legal_spend_report(p_org, p_from, p_to);
    v := v || jsonb_build_object('spend', jsonb_build_object(
      'totals', v_spend->'by_currency', 'by_month', v_spend->'by_month', 'by_category', v_spend->'by_category',
      'by_matter', v_spend->'by_matter', 'by_counsel', v_spend->'by_counsel'));
  end if;

  return v;
end;
$$;

-- 5) Dashboard writes (RPC only).
create or replace function private.save_report_dashboard(p_org uuid, p_id uuid, p_name text, p_description text, p_widgets jsonb, p_shared boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_widgets jsonb := coalesce(p_widgets, '[]'::jsonb);
begin
  if v_uid is null or not private.has_org_role(p_org, array['owner','admin','legal_manager','lawyer','contract_manager']) then
    raise exception 'Reports are not available for your role' using errcode = '42501';
  end if;
  if p_id is null then
    if (select count(*) from public.report_dashboards where organization_id = p_org and owner_user_id = v_uid) >= 20 then
      raise exception 'Dashboard limit reached (20 per member)' using errcode = '54000';
    end if;
    insert into public.report_dashboards(organization_id, owner_user_id, name, description, widgets, is_shared)
    values (p_org, v_uid, btrim(p_name), nullif(btrim(coalesce(p_description, '')), ''), v_widgets, coalesce(p_shared, false))
    returning id into v_id;
  else
    update public.report_dashboards
       set name = btrim(p_name), description = nullif(btrim(coalesce(p_description, '')), ''), widgets = v_widgets, is_shared = coalesce(p_shared, false)
     where id = p_id and organization_id = p_org and owner_user_id = v_uid
    returning id into v_id;
    if v_id is null then
      raise exception 'Dashboard not found' using errcode = 'P0002';
    end if;
  end if;
  insert into public.audit_events(organization_id, actor_user_id, action, resource_type, resource_id, metadata)
  values (p_org, v_uid, case when p_id is null then 'report_dashboard.created' else 'report_dashboard.updated' end, 'report_dashboard', v_id::text,
          jsonb_build_object('name', btrim(p_name), 'shared', coalesce(p_shared, false), 'widgets', jsonb_array_length(v_widgets)));
  return v_id;
end;
$$;

create or replace function private.delete_report_dashboard(p_org uuid, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  n int;
begin
  if v_uid is null or not private.has_org_role(p_org, array['owner','admin','legal_manager','lawyer','contract_manager']) then
    raise exception 'Reports are not available for your role' using errcode = '42501';
  end if;
  delete from public.report_dashboards
   where id = p_id and organization_id = p_org
     and (owner_user_id = v_uid or (is_shared and private.has_org_role(p_org, array['owner','admin'])));
  get diagnostics n = row_count;
  if n = 0 then
    raise exception 'Dashboard not found' using errcode = 'P0002';
  end if;
  insert into public.audit_events(organization_id, actor_user_id, action, resource_type, resource_id, metadata)
  values (p_org, v_uid, 'report_dashboard.deleted', 'report_dashboard', p_id::text, '{}'::jsonb);
end;
$$;

-- 6) Public invoker wrappers + grants.
create or replace function public.report_snapshot(p_org uuid, p_from date, p_to date)
returns jsonb language sql stable set search_path = '' as $$ select private.report_snapshot(p_org, p_from, p_to); $$;
create or replace function public.save_report_dashboard(p_org uuid, p_id uuid, p_name text, p_description text, p_widgets jsonb, p_shared boolean)
returns uuid language sql set search_path = '' as $$ select private.save_report_dashboard(p_org, p_id, p_name, p_description, p_widgets, p_shared); $$;
create or replace function public.delete_report_dashboard(p_org uuid, p_id uuid)
returns void language sql set search_path = '' as $$ select private.delete_report_dashboard(p_org, p_id); $$;

revoke all on function private.report_snapshot(uuid, date, date) from public, anon;
revoke all on function private.save_report_dashboard(uuid, uuid, text, text, jsonb, boolean) from public, anon;
revoke all on function private.delete_report_dashboard(uuid, uuid) from public, anon;
revoke all on function private.report_metric_keys() from public, anon;
grant execute on function private.report_snapshot(uuid, date, date) to authenticated;
grant execute on function private.save_report_dashboard(uuid, uuid, text, text, jsonb, boolean) to authenticated;
grant execute on function private.delete_report_dashboard(uuid, uuid) to authenticated;
grant execute on function private.report_metric_keys() to authenticated;

revoke all on function public.report_snapshot(uuid, date, date) from public, anon;
revoke all on function public.save_report_dashboard(uuid, uuid, text, text, jsonb, boolean) from public, anon;
revoke all on function public.delete_report_dashboard(uuid, uuid) from public, anon;
grant execute on function public.report_snapshot(uuid, date, date) to authenticated;
grant execute on function public.save_report_dashboard(uuid, uuid, text, text, jsonb, boolean) to authenticated;
grant execute on function public.delete_report_dashboard(uuid, uuid) to authenticated;
