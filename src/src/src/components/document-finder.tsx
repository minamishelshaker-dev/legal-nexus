"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Icon } from "@/components/icons";

type Hit = { id: string; title: string; classification: string; current_version: number; created_at: string; snippet: string | null; rank: number };

export const CLASSES: Record<string, { ar: string; en: string; tone: string }> = {
  public: { ar: "عام", en: "Public", tone: "ok" },
  internal: { ar: "داخلي", en: "Internal", tone: "" },
  confidential: { ar: "سري", en: "Confidential", tone: "warn" },
  restricted: { ar: "مقيّد", en: "Restricted", tone: "danger" },
  highly_restricted: { ar: "مقيّد جداً", en: "Highly restricted", tone: "danger" },
};

function highlight(snippet: string) {
  const parts = snippet.split(/(<<.*?>>)/g);
  return parts.map((p, i) => (p.startsWith("<<") ? <mark key={i} style={{ background: "rgba(212,162,70,.35)", color: "inherit", borderRadius: 3, padding: "0 2px" }}>{p.slice(2, -2)}</mark> : <span key={i}>{p}</span>));
}

export default function DocumentFinder({ organizationId, lang }: { organizationId: string; lang: "ar" | "en" }) {
  const ar = lang === "ar";
  const t = (a: string, e: string) => (ar ? a : e);
  const supabase = useMemo(() => createClient(), []);
  const [q, setQ] = useState("");
  const [cls, setCls] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    const timer = setTimeout(async () => {
      const { data, error: err } = await supabase.rpc("search_documents", { p_org: organizationId, p_query: q.trim() || null, p_limit: 50 });
      if (!active) return;
      if (err) setError(err.message);
      else {
        setError("");
        setHits(((data ?? []) as Hit[]).map((h) => ({ ...h, rank: Number(h.rank), current_version: Number(h.current_version) })));
      }
      setLoading(false);
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [q, organizationId, supabase]);

  const shown = cls ? hits.filter((h) => h.classification === cls) : hits;

  return (
    <section className="panel-block" style={{ marginBottom: 16 }}>
      <h2>{t("البحث في المستندات", "Search documents")}</h2>
      <p className="lead">{t("يبحث في العنوان والوصف والوسوم والنص المحفوظ مع كل مستند. تظهر لك فقط المستندات التي تسمح بها صلاحياتك وتصنيف السرية.", "Searches title, description, tags and the stored text of each document. You only see documents your role and confidentiality class allow.")}</p>
      <div className="filter-row" style={{ marginBottom: 12 }}>
        <label style={{ flex: 1, minWidth: 220 }}>{t("كلمات البحث", "Search words")}
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("مثال: عقد توريد أو اسم طرف…", "e.g. supply agreement or a party name…")} style={{ background: "var(--input)", border: "1px solid var(--line)", color: "var(--text)", borderRadius: 10, padding: "10px 12px", font: "inherit", fontSize: 13 }} />
        </label>
        <label>{t("التصنيف", "Classification")}
          <select value={cls} onChange={(e) => setCls(e.target.value)}>
            <option value="">{t("الكل", "All")}</option>
            {Object.keys(CLASSES).map((k) => <option key={k} value={k}>{CLASSES[k][lang]}</option>)}
          </select>
        </label>
      </div>
      {error && <p className="note-err" role="alert">{error}</p>}
      {loading && <div className="dash-empty">{t("جارٍ البحث…", "Searching…")}</div>}
      {!loading && shown.length === 0 && <div className="dash-empty">{q ? t("لا توجد مستندات مطابقة.", "No matching documents.") : t("لا توجد مستندات بعد.", "No documents yet.")}</div>}
      {shown.map((h) => (
        <Link key={h.id} href={`/workspace/documents/${h.id}`} className="result-row">
          <div className="dash-row-main">
            <b>{h.title}</b>
            {h.snippet && <small>{highlight(h.snippet)}</small>}
            {!h.snippet && <small>{new Date(h.created_at).toLocaleDateString(ar ? "ar-EG" : "en-GB")}</small>}
          </div>
          <div className="result-side">
            {h.current_version > 1 && <span className="chip">{t(`إصدار ${h.current_version}`, `v${h.current_version}`)}</span>}
            <span className={"chip " + (CLASSES[h.classification]?.tone ?? "")}>{CLASSES[h.classification]?.[lang] ?? h.classification}</span>
            <Icon name="arrow" size={14} />
          </div>
        </Link>
      ))}
    </section>
  );
}
