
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
revoke all on function private.decide_contract_approval(uuid, text, text) from public, anon;
grant execute on function private.decide_contract_approval(uuid, text, text) to authenticated;
