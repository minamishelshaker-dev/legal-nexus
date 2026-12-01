"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { Icon } from "@/components/icons";

type Lang = "ar" | "en";
type Entity = { id: string; name: string; entity_type: string | null; registration_number: string | null; country_code: string | null; status: string };
type Officer = { id: string; person_name: string; role: string; appointed_on: string | null; ended_on: string | null; signing_authority: string | null; signing_limit: number | null; currency: string; notes: string | null };
type Holder = { id: string; holder_name: string; holder_type: string; share_class: string | null; shares: number | null; share_pct: number; notes: string | null };
type Licence = { id: string; kind: string; name: string; number: string | null; issuer: string | null; issued_on: string | null; expires_on: string | null; status: string; notes: string | null };
type Rule = { id: string; subject: string; delegate_name: string; limit_amount: number | null; currency: string; requires_joint: boolean; notes: string | null };
type Meeting = { id: string; kind: string; title: string; scheduled_at: string; location: string | null; agenda: string | null; minutes: string | null; status: string; minutes_approved_at: string | null };
type Resolution = { id: string; meeting_id: string | null; number: string | null; title: string; body: string; status: string; decided_on: string | null };
type Tab = "overview" | "officers" | "shareholders" | "licences" | "meetings" | "resolutions" | "delegation";

const ROLES: Record<string, { ar: string; en: string }> = {
  chairman: { ar: "رئيس مجلس الإدارة", en: "Chairman" },
  vice_chairman: { ar: "نائب الرئيس", en: "Vice chairman" },
  director: { ar: "عضو مجلس إدارة", en: "Director" },
  managing_director: { ar: "العضو المنتدب", en: "Managing director" },
  manager: { ar: "مدير", en: "Manager" },
  secretary: { ar: "أمين سر", en: "Secretary" },
  auditor: { ar: "مراجع حسابات", en: "Auditor" },
  authorized_signatory: { ar: "مفوّض بالتوقيع", en: "Authorized signatory" },
  other: { ar: "أخرى", en: "Other" },
};
const SIGN: Record<string, { ar: string; en: string }> = {
  none: { ar: "بلا توقيع", en: "No signing" },
  single: { ar: "توقيع منفرد", en: "Single signature" },
  joint: { ar: "توقيع مشترك", en: "Joint signature" },
};
const LIC_KINDS: Record<string, { ar: string; en: string }> = {
  commercial_register: { ar: "سجل تجاري", en: "Commercial register" },
  tax_card: { ar: "بطاقة ضريبية", en: "Tax card" },
  license: { ar: "ترخيص", en: "Licence" },
  permit: { ar: "تصريح", en: "Permit" },
  power_of_attorney: { ar: "توكيل / وكالة", en: "Power of attorney" },
  insurance: { ar: "تأمين", en: "Insurance" },
  other: { ar: "أخرى", en: "Other" },
};
const LIC_STATUS: Record<string, { ar: string; en: string }> = {
  active: { ar: "ساري", en: "Active" },
  expired: { ar: "منتهي", en: "Expired" },
  revoked: { ar: "ملغى", en: "Revoked" },
  renewal_in_progress: { ar: "قيد التجديد", en: "Renewal in progress" },
};
const MTG_KINDS: Record<string, { ar: string; en: string }> = {
  board: { ar: "مجلس إدارة", en: "Board" },
  general_assembly: { ar: "جمعية عامة", en: "General assembly" },
  committee: { ar: "لجنة", en: "Committee" },
};
const MTG_STATUS: Record<string, { ar: string; en: string; tone: string }> = {
  draft: { ar: "مسودة", en: "Draft", tone: "" },
  notice_sent: { ar: "أُرسل الإخطار", en: "Notice sent", tone: "gold" },
  held: { ar: "انعقد", en: "Held", tone: "warn" },
  minutes_approved: { ar: "المحضر معتمد", en: "Minutes approved", tone: "ok" },
  cancelled: { ar: "ملغى", en: "Cancelled", tone: "" },
};
const RES_STATUS: Record<string, { ar: string; en: string; tone: string }> = {
  proposed: { ar: "مقترح", en: "Proposed", tone: "gold" },
  approved: { ar: "معتمد", en: "Approved", tone: "ok" },
  rejected: { ar: "مرفوض", en: "Rejected", tone: "danger" },
  superseded: { ar: "مستبدَل", en: "Superseded", tone: "" },
};
const COLORS = ["#d4a246", "#0a7f94", "#1d5ea8", "#7b5aa6", "#c0392b", "#17804d", "#8a6d3b", "#5a6f8b"];
const CURRENCIES = ["EGP", "USD", "EUR", "SAR", "AED", "GBP"];
const todayIso = () => new Date().toISOString().slice(0, 10);
const daysTo = (d: string) => Math.round((new Date(d + "T00:00:00Z").getTime() - new Date(todayIso() + "T00:00:00Z").getTime()) / 86400000);

export default function EntityWorkspace({ organizationId, entityId, userId, isManager, lang }: { organizationId: string; entityId: string; userId: string; isManager: boolean; lang: Lang }) {
  const ar = lang === "ar";
  const t = (a: string, e: string) => (ar ? a : e);
  const loc = ar ? "ar-EG" : "en-GB";
  const supabase = useMemo(() => createClient(), []);

  const [tab, setTab] = useState<Tab>("overview");
  const [entity, setEntity] = useState<Entity | null>(null);
  const [officers, setOfficers] = useState<Officer[]>([]);
  const [holders, setHolders] = useState<Holder[]>([]);
  const [lics, setLics] = useState<Licence[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [resolutions, setResolutions] = useState<Resolution[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [add, setAdd] = useState(false);
  const [openMtg, setOpenMtg] = useState<string | null>(null);
  const [minutesDraft, setMinutesDraft] = useState("");
  const [renew, setRenew] = useState<{ id: string; date: string } | null>(null);

  const [of, setOf] = useState({ name: "", role: "director", appointed: "", sign: "none", limit: "", currency: "EGP", notes: "" });
  const [hf, setHf] = useState({ name: "", type: "person", cls: "", shares: "", pct: "", notes: "" });
  const [lf, setLf] = useState({ kind: "license", name: "", number: "", issuer: "", issued: "", expires: "", notes: "" });
  const [rf, setRf] = useState({ subject: "", delegate: "", limit: "", currency: "EGP", joint: false, notes: "" });
  const [mf, setMf] = useState({ kind: "board", title: "", at: "", location: "", agenda: "" });
  const [sf, setSf] = useState({ number: "", title: "", body: "", meeting: "" });

  const load = useCallback(async () => {
    const eq = (q: ReturnType<typeof supabase.from>) => q;
    void eq;
    const [e, o, h, l, r, m, s] = await Promise.all([
      supabase.from("corporate_entities").select("id,name,entity_type,registration_number,country_code,status").eq("id", entityId).eq("organization_id", organizationId).maybeSingle(),
      supabase.from("entity_officers").select("id,person_name,role,appointed_on,ended_on,signing_authority,signing_limit,currency,notes").eq("organization_id", organizationId).eq("entity_id", entityId).order("created_at"),
      supabase.from("entity_shareholders").select("id,holder_name,holder_type,share_class,shares,share_pct,notes").eq("organization_id", organizationId).eq("entity_id", entityId).order("share_pct", { ascending: false }),
      supabase.from("entity_licenses").select("id,kind,name,number,issuer,issued_on,expires_on,status,notes").eq("organization_id", organizationId).eq("entity_id", entityId).order("expires_on", { ascending: true, nullsFirst: false }),
      supabase.from("delegation_rules").select("id,subject,delegate_name,limit_amount,currency,requires_joint,notes").eq("organization_id", organizationId).eq("entity_id", entityId).order("created_at"),
      supabase.from("board_meetings").select("id,kind,title,scheduled_at,location,agenda,minutes,status,minutes_approved_at").eq("organization_id", organizationId).eq("entity_id", entityId).order("scheduled_at", { ascending: false }),
      supabase.from("board_resolutions").select("id,meeting_id,number,title,body,status,decided_on").eq("organization_id", organizationId).eq("entity_id", entityId).order("created_at", { ascending: false }),
    ]);
    if (e.error) setError(e.error.message);
    setEntity((e.data ?? null) as Entity | null);
    setOfficers(((o.data ?? []) as Officer[]).map((x) => ({ ...x, signing_limit: x.signing_limit === null ? null : Number(x.signing_limit) })));
    setHolders(((h.data ?? []) as Holder[]).map((x) => ({ ...x, share_pct: Number(x.share_pct), shares: x.shares === null ? null : Number(x.shares) })));
    setLics((l.data ?? []) as Licence[]);
    setRules(((r.data ?? []) as Rule[]).map((x) => ({ ...x, limit_amount: x.limit_amount === null ? null : Number(x.limit_amount) })));
    setMeetings((m.data ?? []) as Meeting[]);
    setResolutions((s.data ?? []) as Resolution[]);
    setLoading(false);
  }, [organizationId, entityId, supabase]);

  useEffect(() => {
    void load();
  }, [load]);

  function reset() {
    setAdd(false);
    setError("");
    setNotice("");
  }
  async function insert(table: string, payload: Record<string, unknown>, done: () => void) {
    setSaving(true);
    setError("");
    const { error: err } = await supabase.from(table).insert({ ...payload, organization_id: organizationId, entity_id: entityId, created_by: userId });
    if (err) setError(err.message);
    else {
      done();
      setAdd(false);
      await load();
    }
    setSaving(false);
  }
  async function patch(table: string, id: string, values: Record<string, unknown>) {
    setError("");
    const { error: err } = await supabase.from(table).update(values).eq("id", id).eq("organization_id", organizationId);
    if (err) setError(err.message);
    else await load();
  }
  async function remove(table: string, id: string) {
    setError("");
    const { error: err } = await supabase.from(table).delete().eq("id", id).eq("organization_id", organizationId);
    if (err) setError(err.message);
    else await load();
  }

  const fmt = (d: string | null) => (d ? new Date(d + (d.length === 10 ? "T00:00:00Z" : "")).toLocaleDateString(loc, { day: "numeric", month: "short", year: "numeric", timeZone: d.length === 10 ? "UTC" : undefined }) : "—");
  const fmtDt = (iso: string) => new Date(iso).toLocaleString(loc, { dateStyle: "medium", timeStyle: "short" });
  const totalPct = holders.reduce((n, x) => n + x.share_pct, 0);
  const currentOfficers = officers.filter((x) => !x.ended_on);
  const expiring = lics.filter((x) => x.expires_on && (x.status === "active" || x.status === "renewal_in_progress") && daysTo(x.expires_on) <= 60);
  const upcoming = meetings.filter((x) => (x.status === "draft" || x.status === "notice_sent") && new Date(x.scheduled_at).getTime() >= Date.now());

  function licChip(x: Licence) {
    if (x.status === "revoked") return <span className="chip">{LIC_STATUS.revoked[lang]}</span>;
    if (!x.expires_on) return <span className="chip ok">{LIC_STATUS[x.status]?.[lang]}</span>;
    const d = daysTo(x.expires_on);
    if (d < 0) return <span className="chip danger">{t(`منتهي منذ ${-d} يوماً`, `Expired ${-d}d ago`)}</span>;
    if (d <= 60) return <span className="chip warn">{t(`ينتهي خلال ${d} يوماً`, `Expires in ${d}d`)}</span>;
    return <span className="chip ok">{LIC_STATUS[x.status]?.[lang]}</span>;
  }

  if (loading) return <div className="dash-empty">{t("جارٍ التحميل…", "Loading…")}</div>;
  if (!entity)
    return (
      <div>
        <Link href="/workspace/governance" className="back-row"><Icon name="arrow" size={14} /> {t("العودة إلى الكيانات", "Back to entities")}</Link>
        <div className="denied"><strong>{t("الكيان غير متاح", "Entity unavailable")}</strong>{error || t("غير موجود أو لا تملك صلاحية عرضه.", "It does not exist or you do not have access.")}</div>
      </div>
    );

  const tabs: { key: Tab; label: string }[] = [
    { key: "overview", label: t("نظرة عامة", "Overview") },
    { key: "officers", label: t("المديرون والمفوّضون", "Officers") + ` (${currentOfficers.length})` },
    { key: "shareholders", label: t("المساهمون", "Shareholders") + ` (${holders.length})` },
    { key: "licences", label: t("التراخيص والوثائق", "Licences") + ` (${lics.length})` },
    { key: "meetings", label: t("الاجتماعات والمحاضر", "Meetings") + ` (${meetings.length})` },
    { key: "resolutions", label: t("القرارات", "Resolutions") + ` (${resolutions.length})` },
    { key: "delegation", label: t("مصفوفة التفويض", "Delegation") + ` (${rules.length})` },
  ];

  const addBtn = (label: string) => (
    <button type="button" className="btn" onClick={() => { setAdd((v) => !v); setError(""); }}>{add ? t("إغلاق", "Close") : label}</button>
  );

  return (
    <div>
      <Link href="/workspace/governance" className="back-row"><Icon name="arrow" size={14} /> {t("العودة إلى الكيانات", "Back to entities")}</Link>
      <div className="people-head">
        <div>
          <div className="people-kicker">{t("سجلات الكيان", "ENTITY RECORDS")}</div>
          <h1>{entity.name}</h1>
          <p className="people-sub">{[entity.entity_type, entity.registration_number, entity.country_code].filter(Boolean).join(" · ")}</p>
        </div>
      </div>

      <div className="tabs" role="tablist">
        {tabs.map((x) => (
          <button key={x.key} type="button" role="tab" aria-selected={tab === x.key} className={"tab" + (tab === x.key ? " active" : "")} onClick={() => { setTab(x.key); reset(); }}>{x.label}</button>
        ))}
      </div>

      {error && <p className="note-err" role="alert">{error}</p>}
      {notice && <p className="note-ok" role="status">{notice}</p>}

      {tab === "overview" && (
        <>
          <div className="gov-grid" style={{ marginBottom: 16 }}>
            <div className="gov-stat"><small>{t("المديرون والمفوّضون الحاليون", "Current officers")}</small><b>{currentOfficers.length}</b></div>
            <div className="gov-stat"><small>{t("تراخيص منتهية أو قريبة الانتهاء", "Licences expired or expiring")}</small><b style={{ color: expiring.length ? "var(--warn)" : undefined }}>{expiring.length}</b></div>
            <div className="gov-stat"><small>{t("اجتماعات قادمة", "Upcoming meetings")}</small><b>{upcoming.length}</b></div>
            <div className="gov-stat"><small>{t("قرارات معتمدة", "Approved resolutions")}</small><b>{resolutions.filter((x) => x.status === "approved").length}</b></div>
          </div>
          <section className="panel-block">
            <h2>{t("هيكل الملكية", "Ownership structure")}</h2>
            {holders.length === 0 ? <div className="dash-empty">{t("لم تُسجَّل نسب مساهمة بعد.", "No shareholdings recorded yet.")}</div> : (
              <>
                <div className="cap-bar" role="img" aria-label={t("رسم هيكل الملكية", "Ownership chart")}>
                  {holders.map((x, i) => <span key={x.id} className="cap-seg" title={`${x.holder_name} ${x.share_pct}%`} style={{ width: Math.min(100, x.share_pct) + "%", background: COLORS[i % COLORS.length] }} />)}
                </div>
                <div className="cap-legend">
                  {holders.map((x, i) => <span key={x.id}><i style={{ background: COLORS[i % COLORS.length] }} />{x.holder_name} {x.share_pct}%</span>)}
                </div>
                {Math.abs(totalPct - 100) > 0.01 && <p className="note-err" style={{ color: "var(--warn)" }}>{t(`مجموع النسب ${totalPct.toFixed(2)}% وليس 100% — راجع السجل.`, `Total is ${totalPct.toFixed(2)}%, not 100% — please review the register.`)}</p>}
              </>
            )}
          </section>
          {expiring.length > 0 && (
            <section className="panel-block">
              <h2>{t("تنبيهات التراخيص", "Licence alerts")}</h2>
              {expiring.map((x) => (
                <div className="cost-row" key={x.id}><div className="cost-main"><b>{x.name}</b><small>{[LIC_KINDS[x.kind]?.[lang], x.number, fmt(x.expires_on)].filter(Boolean).join(" · ")}</small></div>{licChip(x)}</div>
              ))}
            </section>
          )}
          {currentOfficers.length > 0 && (
            <section className="panel-block">
              <h2>{t("صلاحيات التوقيع الحالية", "Current signing authorities")}</h2>
              {currentOfficers.filter((x) => x.signing_authority && x.signing_authority !== "none").map((x) => (
                <div className="cost-row" key={x.id}><div className="cost-main"><b>{x.person_name}</b><small>{ROLES[x.role]?.[lang]}</small></div><span className="chip gold">{SIGN[x.signing_authority ?? "none"]?.[lang]}{x.signing_limit !== null ? ` · ${x.signing_limit.toLocaleString(loc)} ${x.currency}` : ""}</span></div>
              ))}
            </section>
          )}
        </>
      )}

      {tab === "officers" && (
        <section className="panel-block">
          <div className="dash-card-head"><h2>{t("المديرون والمفوّضون بالتوقيع", "Directors & authorized signatories")}</h2>{addBtn(t("+ إضافة", "+ Add"))}</div>
          {add && (
            <form onSubmit={(ev: FormEvent) => { ev.preventDefault(); void insert("entity_officers", { person_name: of.name.trim(), role: of.role, appointed_on: of.appointed || null, signing_authority: of.sign, signing_limit: of.limit === "" ? null : Number(of.limit), currency: of.currency, notes: of.notes.trim() || null }, () => setOf({ ...of, name: "", limit: "", notes: "" })); }}>
              <div className="spend-form">
                <label>{t("الاسم *", "Name *")}<input required minLength={2} maxLength={200} value={of.name} onChange={(e) => setOf({ ...of, name: e.target.value })} /></label>
                <label>{t("الصفة", "Role")}<select value={of.role} onChange={(e) => setOf({ ...of, role: e.target.value })}>{Object.keys(ROLES).map((k) => <option key={k} value={k}>{ROLES[k][lang]}</option>)}</select></label>
                <label>{t("تاريخ التعيين", "Appointed on")}<input type="date" value={of.appointed} onChange={(e) => setOf({ ...of, appointed: e.target.value })} /></label>
                <label>{t("صلاحية التوقيع", "Signing authority")}<select value={of.sign} onChange={(e) => setOf({ ...of, sign: e.target.value })}>{Object.keys(SIGN).map((k) => <option key={k} value={k}>{SIGN[k][lang]}</option>)}</select></label>
                <label>{t("حد التوقيع (اختياري)", "Signing limit (optional)")}<input type="number" min="0" step="0.01" value={of.limit} onChange={(e) => setOf({ ...of, limit: e.target.value })} /></label>
                <label>{t("العملة", "Currency")}<select value={of.currency} onChange={(e) => setOf({ ...of, currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
                <label className="wide">{t("ملاحظات", "Notes")}<textarea rows={2} maxLength={2000} value={of.notes} onChange={(e) => setOf({ ...of, notes: e.target.value })} /></label>
              </div>
              <button className="btn-primary" disabled={saving}>{t("حفظ", "Save")}</button>
            </form>
          )}
          {officers.length === 0 && <div className="dash-empty">{t("لا يوجد مديرون مسجّلون.", "No officers recorded.")}</div>}
          {officers.map((x) => (
            <div className="cost-row" key={x.id}>
              <div className="cost-main"><b>{x.person_name}</b><small>{[ROLES[x.role]?.[lang], x.appointed_on ? t("من ", "from ") + fmt(x.appointed_on) : "", x.ended_on ? t("إلى ", "to ") + fmt(x.ended_on) : "", x.signing_authority && x.signing_authority !== "none" ? SIGN[x.signing_authority]?.[lang] + (x.signing_limit !== null ? ` ${x.signing_limit.toLocaleString(loc)} ${x.currency}` : "") : "", x.notes].filter(Boolean).join(" · ")}</small></div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span className={"chip " + (x.ended_on ? "" : "ok")}>{x.ended_on ? t("منتهية الخدمة", "Ended") : t("حالي", "Current")}</span>
                {!x.ended_on && <button type="button" className="btn" onClick={() => void patch("entity_officers", x.id, { ended_on: todayIso() })}>{t("إنهاء التعيين اليوم", "End appointment today")}</button>}
                {isManager && <button type="button" className="btn-ghost" onClick={() => void remove("entity_officers", x.id)}>{t("حذف", "Delete")}</button>}
              </div>
            </div>
          ))}
        </section>
      )}

      {tab === "shareholders" && (
        <section className="panel-block">
          <div className="dash-card-head"><h2>{t("سجل المساهمين", "Shareholder register")} <span className={"chip " + (Math.abs(totalPct - 100) < 0.01 ? "ok" : "warn")}>{totalPct.toFixed(2)}%</span></h2>{addBtn(t("+ مساهم", "+ Shareholder"))}</div>
          {add && (
            <form onSubmit={(ev: FormEvent) => { ev.preventDefault(); void insert("entity_shareholders", { holder_name: hf.name.trim(), holder_type: hf.type, share_class: hf.cls.trim() || null, shares: hf.shares === "" ? null : Number(hf.shares), share_pct: Number(hf.pct), notes: hf.notes.trim() || null }, () => setHf({ ...hf, name: "", cls: "", shares: "", pct: "", notes: "" })); }}>
              <div className="spend-form">
                <label>{t("اسم المساهم *", "Holder name *")}<input required minLength={2} maxLength={200} value={hf.name} onChange={(e) => setHf({ ...hf, name: e.target.value })} /></label>
                <label>{t("النوع", "Type")}<select value={hf.type} onChange={(e) => setHf({ ...hf, type: e.target.value })}><option value="person">{t("شخص", "Person")}</option><option value="company">{t("شركة", "Company")}</option></select></label>
                <label>{t("النسبة % *", "Share % *")}<input required type="number" min="0" max="100" step="0.0001" value={hf.pct} onChange={(e) => setHf({ ...hf, pct: e.target.value })} /></label>
                <label>{t("عدد الأسهم", "Number of shares")}<input type="number" min="0" step="0.01" value={hf.shares} onChange={(e) => setHf({ ...hf, shares: e.target.value })} /></label>
                <label>{t("فئة الأسهم", "Share class")}<input maxLength={100} value={hf.cls} onChange={(e) => setHf({ ...hf, cls: e.target.value })} /></label>
                <label className="wide">{t("ملاحظات", "Notes")}<input maxLength={2000} value={hf.notes} onChange={(e) => setHf({ ...hf, notes: e.target.value })} /></label>
              </div>
              <button className="btn-primary" disabled={saving}>{t("حفظ", "Save")}</button>
            </form>
          )}
          {holders.length === 0 && <div className="dash-empty">{t("لا يوجد مساهمون مسجّلون.", "No shareholders recorded.")}</div>}
          {holders.map((x) => (
            <div className="cost-row" key={x.id}>
              <div className="cost-main"><b>{x.holder_name}</b><small>{[x.holder_type === "company" ? t("شركة", "Company") : t("شخص", "Person"), x.share_class, x.shares !== null ? x.shares.toLocaleString(loc) + t(" سهم", " shares") : "", x.notes].filter(Boolean).join(" · ")}</small></div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}><span className="chip gold">{x.share_pct}%</span>{isManager && <button type="button" className="btn-ghost" onClick={() => void remove("entity_shareholders", x.id)}>{t("حذف", "Delete")}</button>}</div>
            </div>
          ))}
        </section>
      )}

      {tab === "licences" && (
        <section className="panel-block">
          <div className="dash-card-head"><h2>{t("التراخيص والسجلات والوكالات", "Licences, registrations & powers of attorney")}</h2>{addBtn(t("+ إضافة", "+ Add"))}</div>
          {add && (
            <form onSubmit={(ev: FormEvent) => { ev.preventDefault(); void insert("entity_licenses", { kind: lf.kind, name: lf.name.trim(), number: lf.number.trim() || null, issuer: lf.issuer.trim() || null, issued_on: lf.issued || null, expires_on: lf.expires || null, notes: lf.notes.trim() || null }, () => setLf({ ...lf, name: "", number: "", issuer: "", issued: "", expires: "", notes: "" })); }}>
              <div className="spend-form">
                <label>{t("النوع", "Type")}<select value={lf.kind} onChange={(e) => setLf({ ...lf, kind: e.target.value })}>{Object.keys(LIC_KINDS).map((k) => <option key={k} value={k}>{LIC_KINDS[k][lang]}</option>)}</select></label>
                <label>{t("الاسم *", "Name *")}<input required minLength={2} maxLength={200} value={lf.name} onChange={(e) => setLf({ ...lf, name: e.target.value })} /></label>
                <label>{t("الرقم", "Number")}<input maxLength={100} value={lf.number} onChange={(e) => setLf({ ...lf, number: e.target.value })} /></label>
                <label>{t("الجهة المصدرة", "Issuer")}<input maxLength={200} value={lf.issuer} onChange={(e) => setLf({ ...lf, issuer: e.target.value })} /></label>
                <label>{t("تاريخ الإصدار", "Issued on")}<input type="date" value={lf.issued} onChange={(e) => setLf({ ...lf, issued: e.target.value })} /></label>
                <label>{t("تاريخ الانتهاء", "Expires on")}<input type="date" min={lf.issued || undefined} value={lf.expires} onChange={(e) => setLf({ ...lf, expires: e.target.value })} /></label>
                <label className="wide">{t("ملاحظات", "Notes")}<input maxLength={2000} value={lf.notes} onChange={(e) => setLf({ ...lf, notes: e.target.value })} /></label>
              </div>
              <button className="btn-primary" disabled={saving}>{t("حفظ", "Save")}</button>
            </form>
          )}
          {lics.length === 0 && <div className="dash-empty">{t("لا توجد تراخيص مسجّلة. سيصلك تنبيه قبل انتهاء أي منها بـ 60 يوماً.", "No licences recorded. You will be alerted 60 days before any of them expires.")}</div>}
          {lics.map((x) => (
            <div className="cost-row" key={x.id}>
              <div className="cost-main"><b>{x.name}</b><small>{[LIC_KINDS[x.kind]?.[lang], x.number, x.issuer, x.expires_on ? t("ينتهي ", "Expires ") + fmt(x.expires_on) : "", x.notes].filter(Boolean).join(" · ")}</small></div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                {licChip(x)}
                {x.status === "active" && <button type="button" className="btn" onClick={() => void patch("entity_licenses", x.id, { status: "renewal_in_progress" })}>{t("قيد التجديد", "Renewal started")}</button>}
                {renew?.id === x.id ? (
                  <>
                    <input type="date" value={renew.date} onChange={(e) => setRenew({ id: x.id, date: e.target.value })} style={{ background: "var(--input)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 10, padding: "8px 10px" }} />
                    <button type="button" className="btn gold" onClick={() => { void patch("entity_licenses", x.id, { expires_on: renew.date, status: "active" }); setRenew(null); }}>{t("حفظ التاريخ الجديد", "Save new expiry")}</button>
                  </>
                ) : (
                  <button type="button" className="btn" onClick={() => setRenew({ id: x.id, date: x.expires_on ?? todayIso() })}>{t("تحديث الانتهاء", "Update expiry")}</button>
                )}
                {isManager && <button type="button" className="btn-ghost" onClick={() => void remove("entity_licenses", x.id)}>{t("حذف", "Delete")}</button>}
              </div>
            </div>
          ))}
        </section>
      )}

      {tab === "meetings" && (
        <section className="panel-block">
          <div className="dash-card-head"><h2>{t("الاجتماعات والمحاضر", "Meetings & minutes")}</h2>{addBtn(t("+ اجتماع جديد", "+ New meeting"))}</div>
          {add && (
            <form onSubmit={(ev: FormEvent) => { ev.preventDefault(); void insert("board_meetings", { kind: mf.kind, title: mf.title.trim(), scheduled_at: new Date(mf.at).toISOString(), location: mf.location.trim() || null, agenda: mf.agenda.trim() || null }, () => setMf({ ...mf, title: "", at: "", location: "", agenda: "" })); }}>
              <div className="spend-form">
                <label>{t("النوع", "Type")}<select value={mf.kind} onChange={(e) => setMf({ ...mf, kind: e.target.value })}>{Object.keys(MTG_KINDS).map((k) => <option key={k} value={k}>{MTG_KINDS[k][lang]}</option>)}</select></label>
                <label>{t("العنوان *", "Title *")}<input required minLength={2} maxLength={200} value={mf.title} onChange={(e) => setMf({ ...mf, title: e.target.value })} /></label>
                <label>{t("الموعد *", "Date and time *")}<input required type="datetime-local" value={mf.at} onChange={(e) => setMf({ ...mf, at: e.target.value })} /></label>
                <label>{t("المكان", "Location")}<input maxLength={200} value={mf.location} onChange={(e) => setMf({ ...mf, location: e.target.value })} /></label>
                <label className="wide">{t("جدول الأعمال", "Agenda")}<textarea rows={4} maxLength={10000} value={mf.agenda} onChange={(e) => setMf({ ...mf, agenda: e.target.value })} /></label>
              </div>
              <button className="btn-primary" disabled={saving}>{t("حفظ كمسودة", "Save as draft")}</button>
            </form>
          )}
          {meetings.length === 0 && <div className="dash-empty">{t("لا توجد اجتماعات مسجّلة.", "No meetings recorded.")}</div>}
          {meetings.map((x) => {
            const opened = openMtg === x.id;
            const locked = x.status === "minutes_approved" || x.status === "cancelled";
            return (
              <div key={x.id} style={{ borderTop: "1px solid var(--line)", padding: "14px 0" }}>
                <div className="cost-row" style={{ borderTop: 0, padding: 0 }}>
                  <div className="cost-main"><b>{x.title}</b><small>{[MTG_KINDS[x.kind]?.[lang], fmtDt(x.scheduled_at), x.location].filter(Boolean).join(" · ")}</small></div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <span className={"chip " + (MTG_STATUS[x.status]?.tone ?? "")}>{MTG_STATUS[x.status]?.[lang] ?? x.status}</span>
                    <button type="button" className="btn-ghost" onClick={() => { setOpenMtg(opened ? null : x.id); setMinutesDraft(x.minutes ?? ""); }}>{opened ? t("إخفاء", "Hide") : t("التفاصيل", "Details")}</button>
                  </div>
                </div>
                {opened && (
                  <div className="mtg-body">
                    <b style={{ fontSize: 12 }}>{t("جدول الأعمال", "Agenda")}</b>
                    <pre>{x.agenda || "—"}</pre>
                    <b style={{ fontSize: 12, display: "block", marginTop: 12 }}>{t("المحضر", "Minutes")}{x.minutes_approved_at ? ` · ${t("اعتُمد في ", "approved ")}${fmtDt(x.minutes_approved_at)}` : ""}</b>
                    {x.status === "held" ? (
                      <textarea className="tpl-body" style={{ minHeight: 180, marginTop: 8 }} value={minutesDraft} onChange={(e) => setMinutesDraft(e.target.value)} dir="auto" aria-label={t("نص المحضر", "Minutes text")} />
                    ) : (
                      <pre>{x.minutes || "—"}</pre>
                    )}
                    {!locked && (
                      <div className="btn-row">
                        {x.status === "draft" && <button type="button" className="btn gold" onClick={() => void patch("board_meetings", x.id, { status: "notice_sent" })}>{t("تم إرسال الإخطار", "Mark notice sent")}</button>}
                        {x.status === "notice_sent" && <button type="button" className="btn gold" onClick={() => void patch("board_meetings", x.id, { status: "held" })}>{t("تسجيل انعقاد الاجتماع", "Record as held")}</button>}
                        {x.status === "held" && <button type="button" className="btn" onClick={() => void patch("board_meetings", x.id, { minutes: minutesDraft })}>{t("حفظ المحضر", "Save minutes")}</button>}
                        {x.status === "held" && isManager && <button type="button" className="btn gold" onClick={() => void patch("board_meetings", x.id, { minutes: minutesDraft, status: "minutes_approved" })}>{t("اعتماد المحضر (لا يُعدّل بعده)", "Approve minutes (locked afterwards)")}</button>}
                        {(x.status === "draft" || x.status === "notice_sent") && <button type="button" className="btn-ghost" onClick={() => void patch("board_meetings", x.id, { status: "cancelled" })}>{t("إلغاء الاجتماع", "Cancel meeting")}</button>}
                      </div>
                    )}
                    {x.status === "held" && !isManager && <p className="muted-note">{t("اعتماد المحضر لمدير الشؤون القانونية فقط.", "Only legal managers can approve the minutes.")}</p>}
                    {resolutions.filter((r) => r.meeting_id === x.id).length > 0 && (
                      <div style={{ marginTop: 12 }}>
                        <b style={{ fontSize: 12 }}>{t("قرارات هذا الاجتماع", "Resolutions of this meeting")}</b>
                        {resolutions.filter((r) => r.meeting_id === x.id).map((r) => <div key={r.id} className="cost-row"><div className="cost-main"><b>{(r.number ? r.number + " · " : "") + r.title}</b></div><span className={"chip " + (RES_STATUS[r.status]?.tone ?? "")}>{RES_STATUS[r.status]?.[lang]}</span></div>)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

      {tab === "resolutions" && (
        <section className="panel-block">
          <div className="dash-card-head"><h2>{t("القرارات", "Resolutions")}</h2>{addBtn(t("+ قرار مقترح", "+ Propose resolution"))}</div>
          {add && (
            <form onSubmit={(ev: FormEvent) => { ev.preventDefault(); void insert("board_resolutions", { number: sf.number.trim() || null, title: sf.title.trim(), body: sf.body, meeting_id: sf.meeting || null }, () => setSf({ ...sf, number: "", title: "", body: "" })); }}>
              <div className="spend-form">
                <label>{t("الرقم", "Number")}<input maxLength={60} value={sf.number} onChange={(e) => setSf({ ...sf, number: e.target.value })} /></label>
                <label>{t("العنوان *", "Title *")}<input required minLength={2} maxLength={240} value={sf.title} onChange={(e) => setSf({ ...sf, title: e.target.value })} /></label>
                <label>{t("الاجتماع (اختياري)", "Meeting (optional)")}<select value={sf.meeting} onChange={(e) => setSf({ ...sf, meeting: e.target.value })}><option value="">—</option>{meetings.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select></label>
                <label className="wide">{t("نص القرار *", "Resolution text *")}<textarea required rows={5} maxLength={20000} value={sf.body} onChange={(e) => setSf({ ...sf, body: e.target.value })} /></label>
              </div>
              <button className="btn-primary" disabled={saving}>{t("حفظ كمقترح", "Save as proposed")}</button>
            </form>
          )}
          {resolutions.length === 0 && <div className="dash-empty">{t("لا توجد قرارات.", "No resolutions.")}</div>}
          {resolutions.map((r) => (
            <div key={r.id} style={{ borderTop: "1px solid var(--line)", padding: "14px 0" }}>
              <div className="cost-row" style={{ borderTop: 0, padding: 0 }}>
                <div className="cost-main"><b>{(r.number ? r.number + " · " : "") + r.title}</b><small>{r.decided_on ? t("تم القرار في ", "Decided ") + fmt(r.decided_on) : t("بانتظار القرار", "Awaiting decision")}</small></div>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span className={"chip " + (RES_STATUS[r.status]?.tone ?? "")}>{RES_STATUS[r.status]?.[lang]}</span>
                  {isManager && r.status === "proposed" && <><button type="button" className="btn gold" onClick={() => void patch("board_resolutions", r.id, { status: "approved" })}>{t("اعتماد", "Approve")}</button><button type="button" className="btn" onClick={() => void patch("board_resolutions", r.id, { status: "rejected" })}>{t("رفض", "Reject")}</button></>}
                  {isManager && r.status === "approved" && <button type="button" className="btn" onClick={() => void patch("board_resolutions", r.id, { status: "superseded" })}>{t("استبدال", "Supersede")}</button>}
                </div>
              </div>
              <pre style={{ whiteSpace: "pre-wrap", font: "inherit", fontSize: 13, lineHeight: 1.9, margin: "8px 0 0", color: "var(--text-2)" }}>{r.body}</pre>
            </div>
          ))}
        </section>
      )}

      {tab === "delegation" && (
        <section className="panel-block">
          <div className="dash-card-head"><h2>{t("مصفوفة التفويض", "Delegation of authority matrix")}</h2>{addBtn(t("+ قاعدة جديدة", "+ New rule"))}</div>
          {add && (
            <form onSubmit={(ev: FormEvent) => { ev.preventDefault(); void insert("delegation_rules", { subject: rf.subject.trim(), delegate_name: rf.delegate.trim(), limit_amount: rf.limit === "" ? null : Number(rf.limit), currency: rf.currency, requires_joint: rf.joint, notes: rf.notes.trim() || null }, () => setRf({ ...rf, subject: "", delegate: "", limit: "", notes: "" })); }}>
              <div className="spend-form">
                <label>{t("الموضوع (مثال: توقيع العقود) *", "Subject (e.g. signing contracts) *")}<input required minLength={2} maxLength={200} value={rf.subject} onChange={(e) => setRf({ ...rf, subject: e.target.value })} /></label>
                <label>{t("المفوّض إليه *", "Delegate *")}<input required minLength={2} maxLength={200} value={rf.delegate} onChange={(e) => setRf({ ...rf, delegate: e.target.value })} /></label>
                <label>{t("الحد الأقصى", "Limit")}<input type="number" min="0" step="0.01" value={rf.limit} onChange={(e) => setRf({ ...rf, limit: e.target.value })} /></label>
                <label>{t("العملة", "Currency")}<select value={rf.currency} onChange={(e) => setRf({ ...rf, currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
                <label style={{ display: "flex", alignItems: "center", gap: 8, paddingTop: 18 }}><input type="checkbox" checked={rf.joint} onChange={(e) => setRf({ ...rf, joint: e.target.checked })} />{t("يتطلب توقيعاً مشتركاً", "Requires joint signature")}</label>
                <label className="wide">{t("ملاحظات", "Notes")}<input maxLength={1000} value={rf.notes} onChange={(e) => setRf({ ...rf, notes: e.target.value })} /></label>
              </div>
              <button className="btn-primary" disabled={saving}>{t("حفظ", "Save")}</button>
            </form>
          )}
          {rules.length === 0 && <div className="dash-empty">{t("لا توجد قواعد تفويض مسجّلة.", "No delegation rules recorded.")}</div>}
          {rules.map((x) => (
            <div className="cost-row" key={x.id}>
              <div className="cost-main"><b>{x.subject}</b><small>{[x.delegate_name, x.notes].filter(Boolean).join(" · ")}</small></div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span className="chip gold">{x.limit_amount !== null ? `${t("حتى ", "up to ")}${x.limit_amount.toLocaleString(loc)} ${x.currency}` : t("بلا حد", "No limit")}</span>
                {x.requires_joint && <span className="chip warn">{t("توقيع مشترك", "Joint")}</span>}
                {isManager && <button type="button" className="btn-ghost" onClick={() => void remove("delegation_rules", x.id)}>{t("حذف", "Delete")}</button>}
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
