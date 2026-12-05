"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";

type Lang = "ar" | "en";
type Approval = { id: string; step_no: number; draft_version: number; approver_user_id: string | null; approver_role: string | null; status: string; decision_note: string | null; decided_by: string | null; decided_at: string | null };
type Signed = { id: string; storage_path: string; file_name: string; mime_type: string; file_size_bytes: number; signed_on: string; signers: string | null; created_at: string };
type Person = { user_id: string; display_name: string };
type Step = { kind: "role" | "user"; value: string };

const STATUS: Record<string, { ar: string; en: string; tone: string }> = {
  draft: { ar: "مسودة", en: "Draft", tone: "" },
  in_review: { ar: "قيد المراجعة والاعتماد", en: "In review", tone: "warn" },
  approved: { ar: "معتمد بانتظار التوقيع", en: "Approved, awaiting signature", tone: "gold" },
  signed: { ar: "موقّع", en: "Signed", tone: "ok" },
  active: { ar: "ساري", en: "Active", tone: "ok" },
  expired: { ar: "منتهي", en: "Expired", tone: "" },
  terminated: { ar: "منهى", en: "Terminated", tone: "" },
  archived: { ar: "مؤرشف", en: "Archived", tone: "" },
};
const ROLES: Record<string, { ar: string; en: string }> = {
  owner: { ar: "المالك", en: "Owner" },
  admin: { ar: "مدير النظام", en: "Administrator" },
  legal_manager: { ar: "مدير الشؤون القانونية", en: "Legal manager" },
  lawyer: { ar: "محامٍ", en: "Lawyer" },
  contract_manager: { ar: "مسؤول العقود", en: "Contract manager" },
};
const STEP_STATUS: Record<string, { ar: string; en: string; tone: string }> = {
  pending: { ar: "بانتظار القرار", en: "Pending", tone: "warn" },
  approved: { ar: "أُقِرّ", en: "Approved", tone: "ok" },
  rejected: { ar: "مرفوض", en: "Rejected", tone: "danger" },
  skipped: { ar: "مُتجاوَز", en: "Skipped", tone: "" },
};
const MIME = ["application/pdf", "image/jpeg", "image/png", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"];
const todayIso = () => new Date().toISOString().slice(0, 10);

async function sha256(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export default function ContractWorkflow({ organizationId, contractId, userId, role, lang }: { organizationId: string; contractId: string; userId: string; role: string; lang: Lang }) {
  const ar = lang === "ar";
  const t = (a: string, e: string) => (ar ? a : e);
  const supabase = useMemo(() => createClient(), []);

  const [status, setStatus] = useState("draft");
  const [latest, setLatest] = useState<number | null>(null);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [signed, setSigned] = useState<Signed[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [sf, setSf] = useState({ date: todayIso(), signers: "" });

  const load = useCallback(async () => {
    const [c, d, a, s, p] = await Promise.all([
      supabase.from("contracts").select("status").eq("id", contractId).maybeSingle(),
      supabase.from("contract_drafts").select("version_no").eq("organization_id", organizationId).eq("contract_id", contractId).order("version_no", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("contract_approvals").select("id,step_no,draft_version,approver_user_id,approver_role,status,decision_note,decided_by,decided_at").eq("organization_id", organizationId).eq("contract_id", contractId).order("draft_version", { ascending: false }).order("step_no", { ascending: true }),
      supabase.from("contract_signed_files").select("id,storage_path,file_name,mime_type,file_size_bytes,signed_on,signers,created_at").eq("organization_id", organizationId).eq("contract_id", contractId).order("created_at", { ascending: false }),
      supabase.rpc("list_org_directory", { p_org: organizationId }),
    ]);
    if (c.data) setStatus(c.data.status);
    setLatest(d.data ? Number(d.data.version_no) : null);
    setApprovals((a.data ?? []) as Approval[]);
    setSigned(((s.data ?? []) as Signed[]).map((x) => ({ ...x, file_size_bytes: Number(x.file_size_bytes) })));
    setPeople((p.data ?? []) as Person[]);
  }, [organizationId, contractId, supabase]);

  useEffect(() => {
    void load();
  }, [load]);

  const nameOf = (id: string | null) => (!id ? "—" : id === userId ? t("أنت", "You") : (people.find((x) => x.user_id === id)?.display_name ?? "—"));
  const current = approvals.filter((x) => x.draft_version === latest);
  const history = approvals.filter((x) => x.draft_version !== latest);
  const rounds = Array.from(new Set(history.map((x) => x.draft_version))).sort((x, y) => y - x);
  const fmtDt = (iso: string) => new Date(iso).toLocaleString(ar ? "ar-EG" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
  const approverLabel = (x: Approval) => (x.approver_user_id ? nameOf(x.approver_user_id) : x.approver_role ? ROLES[x.approver_role]?.[lang] ?? x.approver_role : "—");

  const canSubmit = status === "draft" && ["owner", "admin", "legal_manager", "lawyer", "contract_manager"].includes(role);
  const firstPending = current.find((x) => x.status === "pending");
  function mayDecide(x: Approval): boolean {
    if (status !== "in_review" || x.status !== "pending" || firstPending?.id !== x.id) return false;
    return x.approver_user_id === userId || (x.approver_role !== null && x.approver_role === role) || ["owner", "admin"].includes(role);
  }

  async function submitReview(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (!steps) return;
    setSaving(true);
    setError("");
    setNotice("");
    const payload = steps.map((s) => (s.kind === "user" ? { user_id: s.value } : { role: s.value }));
    const { error: err } = await supabase.rpc("submit_contract_for_review", { p_contract: contractId, p_steps: payload });
    if (err) setError(err.message);
    else {
      setNotice(t("أُرسل العقد للمراجعة. تم قفل النص حتى القرار.", "Contract submitted for review. The text is locked until a decision."));
      setSteps(null);
      await load();
    }
    setSaving(false);
  }

  async function decide(a: Approval, decision: "approved" | "rejected") {
    setError("");
    setNotice("");
    const { error: err } = await supabase.rpc("decide_contract_approval", { p_approval: a.id, p_decision: decision, p_note: (notes[a.id] ?? "").trim() || null });
    if (err) setError(err.message);
    else {
      setNotice(decision === "approved" ? t("تم الاعتماد.", "Approved.") : t("تم الرفض وعاد العقد إلى مسودة للتعديل.", "Rejected; the contract returned to draft for changes."));
      await load();
    }
  }

  async function uploadSigned(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (!file) return;
    if (!MIME.includes(file.type)) {
      setError(t("نوع الملف غير مدعوم (PDF أو صورة أو Word).", "Unsupported file type (PDF, image or Word)."));
      return;
    }
    if (file.size > 52428800) {
      setError(t("حجم الملف يتجاوز 50 ميجابايت.", "File exceeds 50 MB."));
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    const safe = file.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);
    const path = `${organizationId}/${contractId}/${crypto.randomUUID()}-${safe}`;
    const hash = await sha256(file);
    const up = await supabase.storage.from("contract-signed-private").upload(path, file, { contentType: file.type, upsert: false });
    if (up.error) {
      setError(up.error.message);
      setSaving(false);
      return;
    }
    const { error: err } = await supabase.rpc("register_signed_contract", {
      p_contract: contractId,
      p_path: path,
      p_name: file.name.replace(/[\\/\u0000-\u001f]/g, "_"),
      p_mime: file.type,
      p_size: file.size,
      p_sha256: hash,
      p_signed_on: sf.date,
      p_signers: sf.signers.trim() || null,
    });
    if (err) {
      await supabase.storage.from("contract-signed-private").remove([path]);
      setError(err.message);
    } else {
      setNotice(t("سُجّلت النسخة الموقّعة وتغيّرت حالة العقد إلى «موقّع».", "Signed copy registered and the contract is now Signed."));
      setFile(null);
      setSf({ date: todayIso(), signers: "" });
      await load();
    }
    setSaving(false);
  }

  async function download(x: Signed) {
    const { data, error: err } = await supabase.storage.from("contract-signed-private").createSignedUrl(x.storage_path, 60, { download: x.file_name });
    if (err || !data) setError(err?.message ?? t("تعذر إنشاء رابط التنزيل.", "Could not create a download link."));
    else window.open(data.signedUrl, "_blank", "noopener");
  }

  const st = STATUS[status];
  const canUpload = ["owner", "admin", "legal_manager", "lawyer", "contract_manager"].includes(role) && ["approved", "signed", "active"].includes(status);

  const chain = (rows: Approval[], interactive: boolean) =>
    rows.map((x) => (
      <div className="cost-row" key={x.id}>
        <div className="cost-main">
          <b>{t(`الخطوة ${x.step_no}: `, `Step ${x.step_no}: `)}{approverLabel(x)}</b>
          <small>{[x.decided_by ? nameOf(x.decided_by) : "", x.decided_at ? fmtDt(x.decided_at) : "", x.decision_note].filter(Boolean).join(" · ")}</small>
          {interactive && mayDecide(x) && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
              <input aria-label={t("ملاحظة القرار", "Decision note")} placeholder={t("ملاحظة (إلزامية عند الرفض)", "Note (required when rejecting)")} value={notes[x.id] ?? ""} onChange={(e) => setNotes({ ...notes, [x.id]: e.target.value })} maxLength={1000} style={{ flex: 1, minWidth: 200, background: "var(--input)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 10, padding: "8px 10px", font: "inherit", fontSize: 12 }} />
              <button type="button" className="btn gold" onClick={() => void decide(x, "approved")}>{t("اعتماد", "Approve")}</button>
              <button type="button" className="btn" onClick={() => void decide(x, "rejected")}>{t("رفض وإعادة للتعديل", "Reject & return")}</button>
            </div>
          )}
        </div>
        <span className={"chip " + (STEP_STATUS[x.status]?.tone ?? "")}>{STEP_STATUS[x.status]?.[lang] ?? x.status}</span>
      </div>
    ));

  return (
    <section className="module-panel" style={{ marginTop: 16 }}>
      <div className="dash-card-head">
        <div>
          <span className="auth-kicker">{t("مسار الاعتماد والتوقيع", "APPROVAL & SIGNATURE")}</span>
          <h2 style={{ margin: "6px 0 0" }}>{t("دورة حياة العقد", "Contract lifecycle")} <span className={"chip " + (st?.tone ?? "")}>{st?.[lang] ?? status}</span></h2>
        </div>
        {canSubmit && !steps && latest !== null && (
          <button type="button" className="btn gold" onClick={() => setSteps([{ kind: "role", value: "legal_manager" }])}>{t("إرسال للمراجعة والاعتماد", "Submit for review")}</button>
        )}
      </div>

      {error && <p className="error-message" role="alert">{error}</p>}
      {notice && <p className="success-message" role="status">{notice}</p>}

      {status === "draft" && latest === null && <div className="dash-empty">{t("أنشئ مسودة نص العقد أولاً (من القالب أو يدوياً) ثم أرسلها للمراجعة.", "Create the contract text draft first (from a template or manually), then submit it for review.")}</div>}

      {steps && (
        <form onSubmit={submitReview}>
          <p className="lead" style={{ color: "var(--muted)", fontSize: 12, lineHeight: 1.8 }}>{t(`تُرسَل المسودة رقم ${latest} للاعتماد بالتسلسل (لا تبدأ الخطوة إلا بعد اعتماد التي قبلها). يُقفَل نص العقد أثناء المراجعة.`, `Draft version ${latest} will be sent for sequential approval (a step starts only after the previous one is approved). The contract text is locked during review.`)}</p>
          {steps.map((s, i) => (
            <div key={i} className="spend-form" style={{ gridTemplateColumns: "110px 1fr auto", alignItems: "end" }}>
              <label>{t(`خطوة ${i + 1}`, `Step ${i + 1}`)}
                <select value={s.kind} onChange={(e) => setSteps(steps.map((x, j) => (j === i ? { kind: e.target.value as "role" | "user", value: e.target.value === "role" ? "legal_manager" : (people[0]?.user_id ?? "") } : x)))}>
                  <option value="role">{t("دور", "Role")}</option>
                  <option value="user">{t("شخص", "Person")}</option>
                </select>
              </label>
              <label>{t("المعتمد", "Approver")}
                <select value={s.value} onChange={(e) => setSteps(steps.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}>
                  {s.kind === "role" ? Object.keys(ROLES).map((k) => <option key={k} value={k}>{ROLES[k][lang]}</option>) : people.map((p) => <option key={p.user_id} value={p.user_id}>{p.display_name}</option>)}
                </select>
              </label>
              {steps.length > 1 && <button type="button" className="btn-ghost" onClick={() => setSteps(steps.filter((_, j) => j !== i))}>{t("حذف", "Remove")}</button>}
            </div>
          ))}
          <div className="btn-row">
            {steps.length < 6 && <button type="button" className="btn-ghost" onClick={() => setSteps([...steps, { kind: "role", value: "owner" }])}>{t("+ خطوة", "+ Step")}</button>}
            <button className="btn-primary" disabled={saving || steps.some((s) => !s.value)}>{saving ? t("جارٍ الإرسال…", "Submitting…") : t("إرسال", "Submit")}</button>
            <button type="button" className="btn-ghost" onClick={() => setSteps(null)}>{t("إلغاء", "Cancel")}</button>
          </div>
        </form>
      )}

      {current.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <b style={{ fontSize: 12, color: "var(--muted)" }}>{t(`سلسلة اعتماد الإصدار ${latest}`, `Approval chain for version ${latest}`)}</b>
          {chain(current, true)}
        </div>
      )}
      {rounds.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <button type="button" className="btn-ghost" onClick={() => setShowHistory((v) => !v)}>{showHistory ? t("إخفاء الجولات السابقة", "Hide earlier rounds") : t(`الجولات السابقة (${rounds.length})`, `Earlier rounds (${rounds.length})`)}</button>
          {showHistory && rounds.map((r) => <div key={r}><b style={{ fontSize: 12, color: "var(--muted)", display: "block", marginTop: 10 }}>{t(`الإصدار ${r}`, `Version ${r}`)}</b>{chain(history.filter((x) => x.draft_version === r), false)}</div>)}
        </div>
      )}

      <div style={{ marginTop: 22 }}>
        <b style={{ fontSize: 12, color: "var(--muted)" }}>{t("النسخ الموقّعة", "Signed copies")} ({signed.length})</b>
        {!canUpload && signed.length === 0 && <div className="dash-empty">{t("تُسجَّل النسخة الموقّعة بعد اعتماد العقد.", "The signed copy is registered after the contract is approved.")}</div>}
        {canUpload && (
          <form onSubmit={uploadSigned}>
            <div className="spend-form">
              <label>{t("الملف الموقّع *", "Signed file *")}<input type="file" required accept={MIME.join(",")} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
              <label>{t("تاريخ التوقيع *", "Signing date *")}<input required type="date" max={todayIso()} value={sf.date} onChange={(e) => setSf({ ...sf, date: e.target.value })} /></label>
              <label className="wide">{t("الموقّعون", "Signatories")}<input maxLength={1000} value={sf.signers} onChange={(e) => setSf({ ...sf, signers: e.target.value })} /></label>
            </div>
            <button className="btn-primary" disabled={saving}>{saving ? t("جارٍ الرفع…", "Uploading…") : t("رفع وتسجيل النسخة الموقّعة", "Upload & register signed copy")}</button>
          </form>
        )}
        {signed.map((x) => (
          <div className="cost-row" key={x.id}>
            <div className="cost-main"><b>{x.file_name}</b><small>{[t("وُقِّع ", "Signed ") + x.signed_on, x.signers, Math.max(1, Math.round(x.file_size_bytes / 1024)) + " KB"].filter(Boolean).join(" · ")}</small></div>
            <button type="button" className="btn" onClick={() => void download(x)}>{t("تنزيل", "Download")}</button>
          </div>
        ))}
      </div>
    </section>
  );
}
