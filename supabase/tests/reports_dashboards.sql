-- Reports & custom dashboards: role gating, tenant isolation, guard trigger, audit.
-- Runs inside a transaction that is always rolled back (ends with RAISE EXCEPTION 'REPORT_TEST <json>').
-- Expected results are listed at the bottom of this file.
do $$
declare
  a_user uuid; a_org uuid;
  lawyer uuid := gen_random_uuid(); cm uuid := gen_random_uuid(); emp uuid := gen_random_uuid(); adm uuid := gen_random_uuid();
  b_user uuid := gen_random_uuid(); b_org uuid;
  res jsonb := '{}'::jsonb; snap jsonb; d1 uuid; d2 uuid; d3 uuid; n bigint; direct_req bigint; direct_contracts bigint;
begin
  select user_id, organization_id into a_user, a_org from public.organization_memberships where membership_role='owner' limit 1;
  select count(*) into direct_req from public.legal_requests where organization_id=a_org;
  select count(*) into direct_contracts from public.contracts where organization_id=a_org;
  insert into auth.users(id,email,aud,role,instance_id) values
    (lawyer,'t-l@example.invalid','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
    (cm,'t-c@example.invalid','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
    (emp,'t-e@example.invalid','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
    (adm,'t-a@example.invalid','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),
    (b_user,'t-b@example.invalid','authenticated','authenticated','00000000-0000-0000-0000-000000000000');
  insert into public.organizations(name,slug,created_by) values ('Tenant B rpt test','b-rpt-test',b_user) returning id into b_org;
  insert into public.organization_memberships(organization_id,user_id,membership_role) values
    (a_org,lawyer,'lawyer'),(a_org,cm,'contract_manager'),(a_org,emp,'employee'),(a_org,adm,'admin'),(b_org,b_user,'owner')
  on conflict (organization_id,user_id) do update set membership_role = excluded.membership_role;

  -- owner
  perform set_config('request.jwt.claims', json_build_object('sub',a_user,'role','authenticated')::text, true);
  execute 'set local role authenticated';
  snap := public.report_snapshot(a_org,'2023-01-01',current_date);
  res := res || jsonb_build_object('owner_sections',(select jsonb_agg(k order by k) from jsonb_object_keys(snap) k),
    'owner_req_total',snap#>>'{requests,kpis,total_in_period}','direct_req',direct_req,
    'owner_contracts_total',snap#>>'{contracts,kpis,total_in_period}','direct_contracts',direct_contracts,
    'owner_has_spend_totals',(snap#>'{spend,totals}') is not null,
    'owner_month_series_len',jsonb_array_length(snap#>'{requests,by_month}'));
  d1 := public.save_report_dashboard(a_org,null,'Exec overview',null,'[{"id":"w1","metric":"requests.kpis","viz":"auto","size":"full"},{"id":"w2","metric":"spend.by_month"}]'::jsonb,true);
  d2 := public.save_report_dashboard(a_org,null,'Private view',null,'[{"id":"p1","metric":"contracts.expiry","viz":"bar"}]'::jsonb,false);
  res := res || jsonb_build_object('owner_saved_ok', d1 is not null and d2 is not null);
  begin perform public.save_report_dashboard(a_org,null,'Bad','x','[{"id":"w1","metric":"secrets.all"}]'::jsonb,false); res := res||jsonb_build_object('bad_metric','ALLOWED!!'); exception when others then res := res||jsonb_build_object('bad_metric',sqlstate); end;
  begin perform public.save_report_dashboard(a_org,null,'Bad','x','[{"id":"w1","metric":"requests.kpis"},{"id":"w1","metric":"requests.kpis"}]'::jsonb,false); res := res||jsonb_build_object('dup_id','ALLOWED!!'); exception when others then res := res||jsonb_build_object('dup_id',sqlstate); end;
  begin perform public.save_report_dashboard(a_org,null,'Bad','x','[{"id":"w1","metric":"requests.kpis","sql":"select 1"}]'::jsonb,false); res := res||jsonb_build_object('extra_field','ALLOWED!!'); exception when others then res := res||jsonb_build_object('extra_field',sqlstate); end;
  begin perform public.save_report_dashboard(a_org,null,'Bad','x','[{"id":"w1","metric":"requests.kpis","viz":"script"}]'::jsonb,false); res := res||jsonb_build_object('bad_viz','ALLOWED!!'); exception when others then res := res||jsonb_build_object('bad_viz',sqlstate); end;
  begin perform public.save_report_dashboard(a_org,null,'Bad','x','{"a":1}'::jsonb,false); res := res||jsonb_build_object('widgets_not_array','ALLOWED!!'); exception when others then res := res||jsonb_build_object('widgets_not_array',sqlstate); end;
  begin perform public.save_report_dashboard(a_org,null,'Bad','x',(select jsonb_agg(jsonb_build_object('id','w'||i,'metric','requests.kpis')) from generate_series(1,25) i),false); res := res||jsonb_build_object('too_many_widgets','ALLOWED!!'); exception when others then res := res||jsonb_build_object('too_many_widgets',sqlstate); end;
  begin perform public.save_report_dashboard(a_org,null,' ','x','[]'::jsonb,false); res := res||jsonb_build_object('blank_name','ALLOWED!!'); exception when others then res := res||jsonb_build_object('blank_name',sqlstate); end;
  begin perform public.report_snapshot(a_org,current_date,current_date-1); res := res||jsonb_build_object('period_reversed','ALLOWED!!'); exception when others then res := res||jsonb_build_object('period_reversed',sqlstate); end;
  begin perform public.report_snapshot(a_org,'2000-01-01',current_date); res := res||jsonb_build_object('period_too_long','ALLOWED!!'); exception when others then res := res||jsonb_build_object('period_too_long',sqlstate); end;
  begin insert into public.report_dashboards(organization_id,owner_user_id,name) values (a_org,a_user,'direct'); res := res||jsonb_build_object('direct_insert','ALLOWED!!'); exception when others then res := res||jsonb_build_object('direct_insert',sqlstate); end;
  begin update public.report_dashboards set name='hacked' where id=d1; get diagnostics n = row_count; res := res||jsonb_build_object('direct_update_rows',n); exception when others then res := res||jsonb_build_object('direct_update',sqlstate); end;

  -- ownership freeze (trigger), checked as the table owner
  execute 'reset role';
  begin update public.report_dashboards set owner_user_id = lawyer where id=d1; res := res||jsonb_build_object('owner_change','ALLOWED!!'); exception when others then res := res||jsonb_build_object('owner_change',sqlstate); end;
  begin update public.report_dashboards set organization_id = b_org where id=d1; res := res||jsonb_build_object('org_change','ALLOWED!!'); exception when others then res := res||jsonb_build_object('org_change',sqlstate); end;

  -- lawyer
  perform set_config('request.jwt.claims', json_build_object('sub',lawyer,'role','authenticated')::text, true);
  execute 'set local role authenticated';
  snap := public.report_snapshot(a_org,'2023-01-01',current_date);
  res := res || jsonb_build_object('lawyer_sections',(select jsonb_agg(k order by k) from jsonb_object_keys(snap) k));
  select count(*) into n from public.report_dashboards where organization_id=a_org;
  res := res || jsonb_build_object('lawyer_sees_dashboards',n);
  begin perform public.save_report_dashboard(a_org,d1,'takeover','x','[]'::jsonb,true); res := res||jsonb_build_object('lawyer_update_others','ALLOWED!!'); exception when others then res := res||jsonb_build_object('lawyer_update_others',sqlstate); end;
  begin perform public.delete_report_dashboard(a_org,d1); res := res||jsonb_build_object('lawyer_delete_shared','ALLOWED!!'); exception when others then res := res||jsonb_build_object('lawyer_delete_shared',sqlstate); end;
  d3 := public.save_report_dashboard(a_org,null,'Lawyer own',null,'[{"id":"a","metric":"matters.by_status","viz":"donut"}]'::jsonb,false);
  res := res || jsonb_build_object('lawyer_own_saved', d3 is not null);

  -- contract manager
  perform set_config('request.jwt.claims', json_build_object('sub',cm,'role','authenticated')::text, true);
  snap := public.report_snapshot(a_org,'2023-01-01',current_date);
  res := res || jsonb_build_object('cm_sections',(select jsonb_agg(k order by k) from jsonb_object_keys(snap) k));
  select count(*) into n from public.report_dashboards where organization_id=a_org;
  res := res || jsonb_build_object('cm_sees_dashboards',n);

  -- employee
  perform set_config('request.jwt.claims', json_build_object('sub',emp,'role','authenticated')::text, true);
  begin perform public.report_snapshot(a_org,'2023-01-01',current_date); res := res||jsonb_build_object('employee_snapshot','ALLOWED!!'); exception when others then res := res||jsonb_build_object('employee_snapshot',sqlstate); end;
  begin perform public.save_report_dashboard(a_org,null,'emp','x','[]'::jsonb,false); res := res||jsonb_build_object('employee_save','ALLOWED!!'); exception when others then res := res||jsonb_build_object('employee_save',sqlstate); end;
  select count(*) into n from public.report_dashboards;
  res := res || jsonb_build_object('employee_sees_dashboards',n);

  -- admin
  perform set_config('request.jwt.claims', json_build_object('sub',adm,'role','authenticated')::text, true);
  begin perform public.delete_report_dashboard(a_org,d2); res := res||jsonb_build_object('admin_delete_private_of_other','ALLOWED!!'); exception when others then res := res||jsonb_build_object('admin_delete_private_of_other',sqlstate); end;
  begin perform public.delete_report_dashboard(a_org,d1); res := res||jsonb_build_object('admin_delete_shared','works'); exception when others then res := res||jsonb_build_object('admin_delete_shared','ERR:'||sqlerrm); end;

  -- other tenant
  perform set_config('request.jwt.claims', json_build_object('sub',b_user,'role','authenticated')::text, true);
  begin perform public.report_snapshot(a_org,'2023-01-01',current_date); res := res||jsonb_build_object('B_snapshot_A','ALLOWED!!'); exception when others then res := res||jsonb_build_object('B_snapshot_A',sqlstate); end;
  begin perform public.save_report_dashboard(a_org,null,'x','x','[]'::jsonb,true); res := res||jsonb_build_object('B_save_into_A','ALLOWED!!'); exception when others then res := res||jsonb_build_object('B_save_into_A',sqlstate); end;
  begin perform public.delete_report_dashboard(a_org,d2); res := res||jsonb_build_object('B_delete_A','ALLOWED!!'); exception when others then res := res||jsonb_build_object('B_delete_A',sqlstate); end;
  select count(*) into n from public.report_dashboards;
  res := res || jsonb_build_object('B_sees_dashboards',n);
  snap := public.report_snapshot(b_org,'2023-01-01',current_date);
  res := res || jsonb_build_object('B_own_req_total',snap#>>'{requests,kpis,total_in_period}','B_own_contracts_total',snap#>>'{contracts,kpis,total_in_period}');
  d3 := public.save_report_dashboard(b_org,null,'B dash',null,'[]'::jsonb,true);
  res := res || jsonb_build_object('B_own_save', d3 is not null);

  -- anon
  execute 'set local role anon';
  begin perform public.report_snapshot(a_org,'2023-01-01',current_date); res := res||jsonb_build_object('anon_snapshot','ALLOWED!!'); exception when others then res := res||jsonb_build_object('anon_snapshot',sqlstate); end;
  begin perform public.save_report_dashboard(a_org,null,'x','x','[]'::jsonb,true); res := res||jsonb_build_object('anon_save','ALLOWED!!'); exception when others then res := res||jsonb_build_object('anon_save',sqlstate); end;
  begin perform count(*) from public.report_dashboards; res := res||jsonb_build_object('anon_select','ALLOWED!!'); exception when others then res := res||jsonb_build_object('anon_select',sqlstate); end;
  execute 'reset role';
  select count(*) into n from public.audit_events where action like 'report_dashboard.%' and organization_id in (a_org,b_org);
  res := res || jsonb_build_object('audit_rows',n);
  raise exception 'REPORT_TEST %', res::text;
end $$;

-- Expected: owner_sections = contracts, documents, governance, investigations, matters, meta, obligations, requests, spend;
--   lawyer_sections = same without spend; cm_sections = contracts, meta, obligations;
--   employee_snapshot/employee_save/B_snapshot_A/B_save_into_A/B_delete_A/anon_* = 42501;
--   bad_metric/dup_id/extra_field/bad_viz/too_many_widgets/period_* = 22023; widgets_not_array = 23514 (check) ; blank_name = 23514;
--   direct_insert/direct_update = 42501 (no table grants); owner_change/org_change = 42501 (guard trigger);
--   lawyer_update_others/lawyer_delete_shared/admin_delete_private_of_other = P0002; admin_delete_shared = works;
--   B_sees_dashboards = 1 (own only); lawyer_sees_dashboards = 1 (shared only); audit_rows = 5.
