"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";

type Lang = "ar" | "en";
type Stage = { id: string; stage: string; started_on: string; ended_on: string | null; outcome: string | null; notes: string | null };
type Party = { id: string; party_role: string; entity_type: string; name: string; contact: string | null; counsel_name: string | null; notes: string | null };
type Task = { id: string; title: string; description: string | null; assignee_user_id: string | null; due_date: string | null; priority: string; status: string };
type Person = { user_id: string; display_name: string };

const STAGES: Record<string, { ar: string; en: string }> = {
  pre_litigation: { ar: "ما قبل التقاضي", en: "Pre-litigation" },
  filing: { ar: "رفع الدعوى / القيد", en: "Filing" },
  first_instance: { ar: "الدرجة الأولى", en: "First instance" },
  appeal: { ar: "الاستئناف", en: "Appeal" },
  cassation: { ar: "النقض", en: "Cassation" },
  execution: { ar: "التنفيذ", en: "Enforcement" },
  settlement: { ar: "تسوية / صلح", en: "Settlement" },
  closed: { ar: "مغلقة", en: "Closed" },
};
const ROLES: Record<string, { ar: string; en: string }> = {
  plaintiff: { ar: "مدعٍ", en: "Plaintiff" },
  defendant: { ar: "مدعى عليه", en: "Defendant" },
  third_party: { ar: "خصم ثالث", en: "Third party" },
  witness: { ar: "شاهد", en: "Witness" },
  expert: { ar: "خبير", en: "Expert" },
  authority: { ar: "جهة / هيئة", en: "Authority" },
  counterparty: { ar: "طرف مقابل", en: "Counterparty" },
  other: { ar: "أخرى", en: "Other" },
};
const ENTITY: Record<string, { ar: string; en: string }> = {
  person: { ar: "شخص", en: "Person" },
  company: { ar: "شركة", en: "Company" },
  authority: { ar: "جهة حكومية", en: "Government body" },
};
const TASK_STATUS: Record<string, { ar: string; en: string; tone: string }> = {
  open: { ar: "مفتوح", en: "Open", tone: "gold" },
  in_progress: { ar: "قيد التنفيذ", en: "In progress", tone: "gold" },
  done: { ar: "منجز", en: "Done", tone: "ok" },
  cancelled: { ar: "ملغى", en: "Cancelled", tone: "" },
};
const PRIORITY: Record<string, { ar: string; en: string }> = {
  low: { ar: "منخفضة", en: "Low" },
  normal: { ar: "عادية", en: "Normal" },
  high: { ar: "مرتفعة", en: "High" },
  critical: { ar: "حرجة", en: "Critical" },
};
const todayIso = () => new Date().toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((new Date(b + "T00:00:00Z").getTime() - new Date(a + "T00:00:00Z").getTime()) / 86400000);

export default function MatterWorkspace({
  organizationId,
  matterId,
  userId,
  canEdit,
  isManager,
  lang,
}: {
  organizationId: string;
  matterId: string;
  userId: string;
  canEdit: boolean;
  isManager: boolean;
  lang: Lang;
}) {
  const ar = lang === "ar";
  const t = (a: string, e: string) => (ar ? a : e);
  const supabase = useMemo(() => createClient(), []);
  const [tab, setTab] = useState<"stages" | "parties" | "tasks">("stages");
  const [stages, setStages] = useState<Stage[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const [sf, setSf] = useState({ stage: "filing", date: todayIso(), notes: "", outcome: "" });
  const [pf, setPf] = useState({ role: "defendant", type: "company", name: "", contact: "", counsel: "", notes: "" });
  const [tf, setTf] = useState({ title: "", description: "", assignee: "", due: "", priority: "normal" });

  const load = useCallback(async () => {
    const [s, p, k, d] = await Promise.all([
      supabase.from("matter_stages").select("id,stage,started_on,ended_on,outcome,notes").eq("organization_id", organizationId).eq("matter_id", matterId).order("started_on", { ascending: true }).order("created_at", { ascending: true }),
      supabase.from("matter_parties").select("id,party_role,entity_type,name,contact,counsel_name,notes").eq("organization_id", organizationId).eq("matter_id", matterId).order("created_at", { ascending: true }),
      supabase.from("matter_tasks").select("id,title,description,assignee_user_id,due_date,priority,status").eq("organization_id", organizationId).eq("matter_id", matterId).order("created_at", { ascending: false }),
      supabase.rpc("list_org_directory", { p_org: organizationId }),
    ]);
    if (s.error) setError(s.error.message);
    else setStages((s.data ?? []) as Stage[]);
    setParties((p.data ?? []) as Party[]);
    setTasks((k.data ?? []) as Task[]);
    setPeople((d.data ?? []) as Person[]);
  }, [organizationId, matterId, supabase]);

  useEffect(() => {
    void load();
  }, [load]);

  const nameOf = (id: string | null) => (!id ? "—" : id === userId ? t("أنت", "You") : (people.find((x) => x.user_id === id)?.display_name ?? "—"));
  const current = stages.find((x) => !x.ended_on) ?? null;

  async function advance(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    const { error: err } = await supabase.rpc("advance_matter_stage", { p_matter: matterId, p_stage: sf.stage, p_date: sf.date, p_notes: sf.notes.trim() || null, p_outcome: sf.outcome.trim() || null });
    if (err) setError(err.message);
    else {
      setNotice(t("تم تحديث مرحلة القضية.", "Matter stage updated."));
      setSf({ ...sf, notes: "", outcome: "" });
      setOpen(false);
      await load();
    }
    setSaving(false);
  }

  async function addParty(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    setSaving(true);
    setError("");
    const { error: err } = await supabase.from("matter_parties").insert({
      organization_id: organizationId,
      matter_id: matterId,
      created_by: userId,
      party_role: pf.role,
      entity_type: pf.type,
      name: pf.name.trim(),
      contact: pf.contact.trim() || null,
      counsel_name: pf.counsel.trim() || null,
      notes: pf.notes.trim() || null,
    });
    if (err) setError(err.message);
    else {
      setPf({ ...pf, name: "", contact: "", counsel: "", notes: "" });
      setOpen(false);
      await load();
    }
    setSaving(false);
  }

  async function removeParty(id: string) {
    const { error: err } = await supabase.from("matter_parties").delete().eq("id", id).eq("organization_id", organizationId);
    if (err) setError(err.message);
    else await load();
  }

  async function addTask(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    setSaving(true);
    setError("");
    const { error: err } = await supabase.from("matter_tasks").insert({
      organization_id: organizationId,
      matter_id: matterId,
      created_by: userId,
      title: tf.title.trim(),
      description: tf.description.trim() || null,
      assignee_user_id: tf.assignee || null,
      due_date: tf.due || null,
      priority: tf.priority,
    });
    if (err) setError(err.message);
    else {
      setTf({ ...tf, title: "", description: "", due: "" });
      setOpen(false);
      await load();
    }
    setSaving(false);
  }

  async function setTaskStatus(id: string, status: string) {
    const { error: err } = await supabase.from("matter_tasks").update({ status }).eq("id", id).eq("organization_id", organizationId);
    if (err) setError(err.message);
    else await load();
  }

  const fmt = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString(ar ? "ar-EG" : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const activeTasks = tasks.filter((x) => x.status === "open" || x.status === "in_progress").length;

  return (
    <section className="module-panel" style={{ marginTop: 16 }}>
      <div className="dash-card-head">
        <div>
          <span className="auth-kicker">{t("ملف القضية", "MATTER FILE")}</span>
          <h2 style={{ margin: "6px 0 0" }}>
            {t("المراحل والأطراف والمهام", "Stages, parties & tasks")}{" "}
            {current && <span className="chip gold">{STAGES[current.stage]?.[lang] ?? current.stage}</span>}
          </h2>
        </div>
        {canEdit && (
          <button type="button" className="btn" onClick={() => setOpen((v) => !v)}>
            {open ? t("إغلاق", "Close") : tab === "stages" ? t("تغيير المرحلة", "Change stage") : tab === "parties" ? t("+ طرف جديد", "+ New party") : t("+ مهمة جديدة", "+ New task")}
          </button>
        )}
      </div>

      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "stages"} className={"tab" + (tab === "stages" ? " active" : "")} onClick={() => { setTab("stages"); setOpen(false); }}>{t("مراحل التقاضي", "Stages")} ({stages.length})</button>
        <button type="button" role="tab" aria-selected={tab === "parties"} className={"tab" + (tab === "parties" ? " active" : "")} onClick={() => { setTab("parties"); setOpen(false); }}>{t("الأطراف", "Parties")} ({parties.length})</button>
        <button type="button" role="tab" aria-selected={tab === "tasks"} className={"tab" + (tab === "tasks" ? " active" : "")} onClick={() => { setTab("tasks"); setOpen(false); }}>{t("المهام", "Tasks")} ({activeTasks})</button>
      </div>

      {error && <p className="error-message" role="alert">{error}</p>}
      {notice && <p className="success-message" role="status">{notice}</p>}

      {tab === "stages" && (
        <>
          {open && canEdit && (
            <form onSubmit={advance}>
              <div className="spend-form">
                <label>{t("المرحلة الجديدة", "New stage")}<select value={sf.stage} onChange={(e) => setSf({ ...sf, stage: e.target.value })}>{Object.keys(STAGES).filter((k) => k !== current?.stage).map((k) => <option key={k} value={k}>{STAGES[k][lang]}</option>)}</select></label>
                <label>{t("تاريخ البدء", "Start date")}<input required type="date" max={todayIso()} min={current?.started_on} value={sf.date} onChange={(e) => setSf({ ...sf, date: e.target.value })} /></label>
                {current && <label>{t("نتيجة المرحلة السابقة (اختياري)", "Outcome of previous stage (optional)")}<input maxLength={1000} value={sf.outcome} onChange={(e) => setSf({ ...sf, outcome: e.target.value })} /></label>}
                <label className="wide">{t("ملاحظات", "Notes")}<textarea rows={2} maxLength={2000} value={sf.notes} onChange={(e) => setSf({ ...sf, notes: e.target.value })} /></label>
              </div>
              <button className="btn-primary" disabled={saving}>{t("تأكيد انتقال المرحلة", "Confirm stage change")}</button>
              <p className="muted-note" style={{ marginTop: 8 }}>{t("إنهاء المرحلة الحالية تلقائياً بتاريخ بداية الجديدة. اختيار «مغلقة» يغلق ملف القضية.", "The current stage ends automatically on the new stage's start date. Choosing 'Closed' closes the matter file.")}</p>
            </form>
          )}
          {stages.length === 0 ? (
            <div className="dash-empty">{t("لم تُسجَّل مراحل لهذه القضية بعد. ابدأ بتحديد المرحلة الحالية.", "No stages recorded yet. Start by setting the current stage.")}</div>
          ) : (
            <div className="timeline" style={{ marginTop: 14 }}>
              {stages.map((x) => (
                <div className="tl-item" key={x.id}>
                  <span className="tl-dot" style={x.ended_on ? { background: "var(--line-strong)", boxShadow: "none" } : undefined} />
                  <div className="tl-body">
                    <b>{STAGES[x.stage]?.[lang] ?? x.stage} {!x.ended_on && <span className="chip gold">{t("الحالية", "Current")}</span>}</b>
                    <small>{fmt(x.started_on)}{x.ended_on ? " → " + fmt(x.ended_on) + " · " + t(`${daysBetween(x.started_on, x.ended_on)} يوماً`, `${daysBetween(x.started_on, x.ended_on)} days`) : " · " + t(`منذ ${daysBetween(x.started_on, todayIso())} يوماً`, `${daysBetween(x.started_on, todayIso())} days ago`)}</small>
                    {x.outcome && <p>{t("النتيجة: ", "Outcome: ")}{x.outcome}</p>}
                    {x.notes && <p>{x.notes}</p>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {tab === "parties" && (
        <>
          {open && canEdit && (
            <form onSubmit={addParty}>
              <div className="spend-form">
                <label>{t("صفة الطرف", "Role")}<select value={pf.role} onChange={(e) => setPf({ ...pf, role: e.target.value })}>{Object.keys(ROLES).map((k) => <option key={k} value={k}>{ROLES[k][lang]}</option>)}</select></label>
                <label>{t("النوع", "Type")}<select value={pf.type} onChange={(e) => setPf({ ...pf, type: e.target.value })}>{Object.keys(ENTITY).map((k) => <option key={k} value={k}>{ENTITY[k][lang]}</option>)}</select></label>
                <label>{t("الاسم *", "Name *")}<input required minLength={2} maxLength={200} value={pf.name} onChange={(e) => setPf({ ...pf, name: e.target.value })} /></label>
                <label>{t("بيانات التواصل", "Contact")}<input maxLength={300} value={pf.contact} onChange={(e) => setPf({ ...pf, contact: e.target.value })} /></label>
                <label>{t("وكيله / محاميه", "Their counsel")}<input maxLength={200} value={pf.counsel} onChange={(e) => setPf({ ...pf, counsel: e.target.value })} /></label>
                <label className="wide">{t("ملاحظات", "Notes")}<textarea rows={2} maxLength={2000} value={pf.notes} onChange={(e) => setPf({ ...pf, notes: e.target.value })} /></label>
              </div>
              <button className="btn-primary" disabled={saving}>{t("حفظ الطرف", "Save party")}</button>
            </form>
          )}
          {parties.length === 0 ? (
            <div className="dash-empty">{t("لا توجد أطراف مسجّلة.", "No parties recorded.")}</div>
          ) : (
            parties.map((x) => (
              <div className="cost-row" key={x.id}>
                <div className="cost-main">
                  <b>{x.name}</b>
                  <small>{[ENTITY[x.entity_type]?.[lang], x.contact, x.counsel_name ? t("المحامي: ", "Counsel: ") + x.counsel_name : "", x.notes].filter(Boolean).join(" · ")}</small>
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <span className="chip gold">{ROLES[x.party_role]?.[lang] ?? x.party_role}</span>
                  {isManager && <button type="button" className="btn-ghost" onClick={() => void removeParty(x.id)}>{t("حذف", "Delete")}</button>}
                </div>
              </div>
            ))
          )}
        </>
      )}

      {tab === "tasks" && (
        <>
          {open && canEdit && (
            <form onSubmit={addTask}>
              <div className="spend-form">
                <label className="wide">{t("المهمة *", "Task *")}<input required minLength={2} maxLength={200} value={tf.title} onChange={(e) => setTf({ ...tf, title: e.target.value })} /></label>
                <label>{t("المسؤول", "Assignee")}<select value={tf.assignee} onChange={(e) => setTf({ ...tf, assignee: e.target.value })}><option value="">—</option>{people.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}</select></label>
                <label>{t("تاريخ الاستحقاق", "Due date")}<input type="date" value={tf.due} onChange={(e) => setTf({ ...tf, due: e.target.value })} /></label>
                <label>{t("الأولوية", "Priority")}<select value={tf.priority} onChange={(e) => setTf({ ...tf, priority: e.target.value })}>{Object.keys(PRIORITY).map((k) => <option key={k} value={k}>{PRIORITY[k][lang]}</option>)}</select></label>
                <label className="wide">{t("التفاصيل", "Details")}<textarea rows={2} maxLength={2000} value={tf.description} onChange={(e) => setTf({ ...tf, description: e.target.value })} /></label>
              </div>
              <button className="btn-primary" disabled={saving}>{t("حفظ المهمة", "Save task")}</button>
            </form>
          )}
          {tasks.length === 0 ? (
            <div className="dash-empty">{t("لا توجد مهام لهذه القضية.", "No tasks for this matter.")}</div>
          ) : (
            tasks.map((x) => {
              const active = x.status === "open" || x.status === "in_progress";
              const overdue = active && x.due_date && x.due_date < todayIso();
              return (
                <div className="cost-row" key={x.id}>
                  <div className="cost-main">
                    <b style={x.status === "done" || x.status === "cancelled" ? { textDecoration: "line-through", opacity: 0.65 } : undefined}>{x.title}</b>
                    <small>{[nameOf(x.assignee_user_id), x.due_date ? t("الاستحقاق ", "Due ") + fmt(x.due_date) : "", PRIORITY[x.priority]?.[lang], x.description].filter(Boolean).join(" · ")}</small>
                  </div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    {overdue && <span className="chip danger">{t("متأخرة", "Overdue")}</span>}
                    <span className={"chip " + (TASK_STATUS[x.status]?.tone ?? "")}>{TASK_STATUS[x.status]?.[lang] ?? x.status}</span>
                    {canEdit && x.status === "open" && <button type="button" className="btn" onClick={() => void setTaskStatus(x.id, "in_progress")}>{t("بدء", "Start")}</button>}
                    {canEdit && active && <button type="button" className="btn" onClick={() => void setTaskStatus(x.id, "done")}>{t("إنجاز", "Complete")}</button>}
                    {canEdit && active && <button type="button" className="btn-ghost" onClick={() => void setTaskStatus(x.id, "cancelled")}>{t("إلغاء", "Cancel")}</button>}
                    {canEdit && !active && <button type="button" className="btn-ghost" onClick={() => void setTaskStatus(x.id, "open")}>{t("إعادة فتح", "Reopen")}</button>}
                  </div>
                </div>
              );
            })
          )}
        </>
      )}
    </section>
  );
}
