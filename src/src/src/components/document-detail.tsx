"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { Icon } from "@/components/icons";
import { CLASSES } from "@/components/document-finder";

type Doc = {
  id: string;
  title: string;
  classification: string;
  mime_type: string | null;
  current_version: number;
  description: string | null;
  tags: string[];
  content_text: string | null;
  retention_until: string | null;
  legal_hold: boolean;
  legal_hold_reason: string | null;
  created_at: string;
  uploaded_by: string;
};
type Version = { id: string; version_no: number; storage_key: string; file_name: string; mime_type: string | null; file_size_bytes: number | null; note: string | null; uploaded_by: string; created_at: string };
type Person = { user_id: string; display_name: string };

const MIME = ["application/pdf", "image/jpeg", "image/png", "text/plain", "text/csv", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation"];
const todayIso = () => new Date().toISOString().slice(0, 10);

async function sha256(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export default function DocumentDetail({ organizationId, documentId, userId, role, lang }: { organizationId: string; documentId: string; userId: string; role: string; lang: "ar" | "en" }) {
  const ar = lang === "ar";
  const t = (a: string, e: string) => (ar ? a : e);
  const loc = ar ? "ar-EG" : "en-GB";
  const supabase = useMemo(() => createClient(), []);

  const [doc, setDoc] = useState<Doc | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [meta, setMeta] = useState({ description: "", tags: "", content: "" });
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [ret, setRet] = useState({ until: "", reason: "" });

  const isManager = ["owner", "admin", "legal_manager"].includes(role);
  const isLegal = ["owner", "admin", "legal_manager", "lawyer"].includes(role);

  const load = useCallback(async () => {
    const [d, v, p] = await Promise.all([
      supabase.from("documents").select("id,title,classification,mime_type,current_version,description,tags,content_text,retention_until,legal_hold,legal_hold_reason,created_at,uploaded_by").eq("id", documentId).eq("organization_id", organizationId).maybeSingle(),
      supabase.from("document_versions").select("id,version_no,storage_key,file_name,mime_type,file_size_bytes,note,uploaded_by,created_at").eq("organization_id", organizationId).eq("document_id", documentId).order("version_no", { ascending: false }),
      supabase.rpc("list_org_directory", { p_org: organizationId }),
    ]);
    if (d.error) setError(d.error.message);
    const row = (d.data ?? null) as Doc | null;
    setDoc(row);
    if (row) {
      setMeta({ description: row.description ?? "", tags: (row.tags ?? []).join(", "), content: row.content_text ?? "" });
      setRet((r) => ({ ...r, until: row.retention_until ?? "" }));
    }
    setVersions(((v.data ?? []) as Version[]).map((x) => ({ ...x, file_size_bytes: x.file_size_bytes === null ? null : Number(x.file_size_bytes) })));
    setPeople((p.data ?? []) as Person[]);
    setLoading(false);
  }, [organizationId, documentId, supabase]);

  useEffect(() => {
    void load();
  }, [load]);

  const nameOf = (id: string) => (id === userId ? t("أنت", "You") : (people.find((x) => x.user_id === id)?.display_name ?? "—"));
  const canEdit = !!doc && (doc.uploaded_by === userId || isLegal);
  const fmtDt = (iso: string) => new Date(iso).toLocaleString(loc, { dateStyle: "medium", timeStyle: "short" });
  const fmtD = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString(loc, { dateStyle: "medium", timeZone: "UTC" });

  async function saveMeta(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    const tags = meta.tags.split(/[,،]/).map((x) => x.trim()).filter(Boolean);
    const { error: err } = await supabase.rpc("update_document_metadata", { p_document: documentId, p_description: meta.description, p_tags: tags, p_content_text: meta.content });
    if (err) setError(err.message);
    else {
      setNotice(t("تم حفظ التفاصيل وتحديث فهرس البحث.", "Details saved and the search index updated."));
      await load();
    }
    setSaving(false);
  }

  async function uploadVersion(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (!file || !doc) return;
    if (!MIME.includes(file.type)) {
      setError(t("نوع الملف غير مدعوم.", "Unsupported file type."));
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
    const path = `${organizationId}/${documentId}/${crypto.randomUUID()}-${safe}`;
    const hash = await sha256(file);
    const up = await supabase.storage.from("organization-documents-private").upload(path, file, { contentType: file.type, upsert: false });
    if (up.error) {
      setError(up.error.message);
      setSaving(false);
      return;
    }
    const { data, error: err } = await supabase.rpc("add_document_version", { p_document: documentId, p_path: path, p_name: file.name.replace(/[\\/\u0000-\u001f]/g, "_"), p_mime: file.type, p_size: file.size, p_sha256: hash, p_note: note.trim() || null });
    if (err) {
      await supabase.storage.from("organization-documents-private").remove([path]);
      setError(err.message);
    } else {
      if (file.type === "text/plain" && file.size <= 400000) {
        const text = await file.text();
        await supabase.rpc("update_document_metadata", { p_document: documentId, p_description: meta.description, p_tags: meta.tags.split(/[,،]/).map((x) => x.trim()).filter(Boolean), p_content_text: text });
      }
      setNotice(t(`أُضيف الإصدار ${data}.`, `Version ${data} added.`));
      setFile(null);
      setNote("");
      await load();
    }
    setSaving(false);
  }

  async function download(v: Version) {
    const { data, error: err } = await supabase.storage.from("organization-documents-private").createSignedUrl(v.storage_key, 60, { download: v.file_name });
    if (err || !data) setError(err?.message ?? t("تعذر إنشاء رابط التنزيل.", "Could not create a download link."));
    else window.open(data.signedUrl, "_blank", "noopener");
  }

  async function retention(hold: boolean | null) {
    if (!doc) return;
    setSaving(true);
    setError("");
    setNotice("");
    const nextHold = hold === null ? doc.legal_hold : hold;
    const { error: err } = await supabase.rpc("set_document_retention", { p_document: documentId, p_retention_until: ret.until || null, p_legal_hold: nextHold, p_reason: nextHold ? (ret.reason || doc.legal_hold_reason || "") : null });
    if (err) setError(err.message);
    else {
      setNotice(t("تم تحديث الاحتفاظ والتجميد القانوني.", "Retention and legal hold updated."));
      setRet({ ...ret, reason: "" });
      await load();
    }
    setSaving(false);
  }

  if (loading) return <div className="dash-empty">{t("جارٍ التحميل…", "Loading…")}</div>;
  if (!doc)
    return (
      <div>
        <Link href="/workspace/documents" className="back-row"><Icon name="arrow" size={14} /> {t("العودة إلى المستندات", "Back to documents")}</Link>
        <div className="denied"><strong>{t("المستند غير متاح", "Document unavailable")}</strong>{error || t("غير موجود أو لا تملك صلاحية عرضه.", "It does not exist or you do not have access.")}</div>
      </div>
    );

  const retentionActive = doc.retention_until && doc.retention_until > todayIso();

  return (
    <div>
      <Link href="/workspace/documents" className="back-row"><Icon name="arrow" size={14} /> {t("العودة إلى المستندات", "Back to documents")}</Link>
      <div className="people-head">
        <div>
          <div className="people-kicker">{t("مستند", "DOCUMENT")}</div>
          <h1>{doc.title}</h1>
          <p className="people-sub" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span className={"chip " + (CLASSES[doc.classification]?.tone ?? "")}>{CLASSES[doc.classification]?.[lang] ?? doc.classification}</span>
            <span className="chip gold">{t(`الإصدار ${doc.current_version}`, `Version ${doc.current_version}`)}</span>
            {doc.legal_hold && <span className="chip danger">{t("تجميد قانوني", "Legal hold")}</span>}
            {retentionActive && <span className="chip warn">{t("محفوظ حتى ", "Retained until ")}{fmtD(doc.retention_until as string)}</span>}
            {doc.tags.map((x) => <span key={x} className="chip">#{x}</span>)}
          </p>
        </div>
      </div>

      {error && <p className="note-err" role="alert">{error}</p>}
      {notice && <p className="note-ok" role="status">{notice}</p>}

      <section className="panel-block">
        <h2>{t("الإصدارات", "Versions")} ({versions.length})</h2>
        {versions.map((v) => (
          <div className="cost-row" key={v.id}>
            <div className="cost-main">
              <b>{t(`الإصدار ${v.version_no}`, `Version ${v.version_no}`)} · {v.file_name}</b>
              <small>{[nameOf(v.uploaded_by), fmtDt(v.created_at), v.file_size_bytes !== null ? Math.max(1, Math.round(v.file_size_bytes / 1024)) + " KB" : "", v.note].filter(Boolean).join(" · ")}</small>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {v.version_no === doc.current_version && <span className="chip ok">{t("الحالي", "Current")}</span>}
              <button type="button" className="btn" onClick={() => void download(v)}>{t("تنزيل", "Download")}</button>
            </div>
          </div>
        ))}
        {canEdit && (
          <form onSubmit={uploadVersion} style={{ marginTop: 14 }}>
            <div className="spend-form">
              <label>{t("إضافة إصدار جديد *", "Add a new version *")}<input type="file" required accept={MIME.join(",")} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
              <label className="wide">{t("ماذا تغيّر؟", "What changed?")}<input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
            </div>
            <button className="btn-primary" disabled={saving}>{saving ? t("جارٍ الرفع…", "Uploading…") : t("رفع الإصدار", "Upload version")}</button>
            <p className="muted-note" style={{ marginTop: 8 }}>{t("الإصدارات السابقة تبقى محفوظة ولا تُستبدل. ملفات النص العادي (.txt) يُستخرج نصها تلقائياً للبحث.", "Earlier versions are kept, never overwritten. Plain-text (.txt) files have their text extracted automatically for search.")}</p>
          </form>
        )}
      </section>

      {canEdit && (
        <section className="panel-block">
          <h2>{t("التفاصيل والبحث", "Details & search")}</h2>
          <form onSubmit={saveMeta}>
            <div className="spend-form">
              <label className="wide">{t("الوصف", "Description")}<textarea rows={2} maxLength={2000} value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} /></label>
              <label className="wide">{t("الوسوم (مفصولة بفاصلة)", "Tags (comma separated)")}<input value={meta.tags} onChange={(e) => setMeta({ ...meta, tags: e.target.value })} /></label>
              <label className="wide">{t("النص المفهرس للبحث (الصق نص المستند أو ملخصاً له)", "Indexed text for search (paste the document text or a summary)")}<textarea rows={8} maxLength={500000} value={meta.content} onChange={(e) => setMeta({ ...meta, content: e.target.value })} dir="auto" /></label>
            </div>
            <button className="btn-primary" disabled={saving}>{t("حفظ", "Save")}</button>
            <p className="muted-note" style={{ marginTop: 8 }}>{t("الاستخراج التلقائي من ملفات PDF والصور (OCR) غير متوفر بعد: البحث يعتمد حالياً على العنوان والوصف والوسوم والنص الذي تضيفه.", "Automatic extraction from PDFs and images (OCR) is not available yet: search currently relies on the title, description, tags and the text you add.")}</p>
          </form>
        </section>
      )}

      <section className="panel-block">
        <h2>{t("الاحتفاظ والتجميد القانوني", "Retention & legal hold")}</h2>
        <p className="lead">{t("المستند خلال فترة الاحتفاظ أو تحت التجميد القانوني لا يمكن حذفه. فترة الاحتفاظ تُمدّد ولا تُقصَّر.", "A document inside its retention period or under legal hold cannot be deleted. Retention can be extended, never shortened.")}</p>
        <div className="cost-row">
          <div className="cost-main">
            <b>{t("الاحتفاظ حتى", "Retain until")}: {doc.retention_until ? fmtD(doc.retention_until) : t("غير محدد", "not set")}</b>
            {doc.legal_hold && <small>{t("تجميد قانوني: ", "Legal hold: ")}{doc.legal_hold_reason}</small>}
          </div>
          <span className={"chip " + (doc.legal_hold ? "danger" : retentionActive ? "warn" : "")}>{doc.legal_hold ? t("مجمّد", "On hold") : retentionActive ? t("محفوظ", "Retained") : t("يمكن حذفه", "Deletable")}</span>
        </div>
        {isManager ? (
          <div className="spend-form" style={{ marginTop: 12 }}>
            <label>{t("الاحتفاظ حتى تاريخ", "Retain until")}<input type="date" value={ret.until} onChange={(e) => setRet({ ...ret, until: e.target.value })} /></label>
            <label className="wide">{t("سبب التجميد القانوني (مطلوب عند التجميد)", "Legal hold reason (required to place a hold)")}<input maxLength={500} value={ret.reason} onChange={(e) => setRet({ ...ret, reason: e.target.value })} /></label>
            <div className="btn-row wide" style={{ marginTop: 0 }}>
              <button type="button" className="btn" disabled={saving} onClick={() => void retention(null)}>{t("حفظ تاريخ الاحتفاظ", "Save retention")}</button>
              {!doc.legal_hold && <button type="button" className="btn gold" disabled={saving} onClick={() => void retention(true)}>{t("وضع تجميد قانوني", "Place legal hold")}</button>}
              {doc.legal_hold && <button type="button" className="btn" disabled={saving} onClick={() => void retention(false)}>{t("رفع التجميد القانوني", "Release legal hold")}</button>}
            </div>
          </div>
        ) : (
          <p className="muted-note">{t("تعديل الاحتفاظ والتجميد لمدير الشؤون القانونية فقط.", "Only legal managers can change retention and legal hold.")}</p>
        )}
      </section>
    </div>
  );
}
