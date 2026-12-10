"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { EXPENSE_CATEGORIES } from "@/components/matter-costs";

type Lang = "ar" | "en";
type Viz = "auto" | "bar" | "donut" | "table" | "columns";
type Size = "half" | "full";
type Widget = { id: string; metric: string; viz?: Viz; size?: Size };
type DashRow = { id: string; owner_user_id: string; name: string; description: string | null; widgets: Widget[]; is_shared: boolean };
type Shape = "kpi" | "dist" | "month" | "currency" | "spend_totals" | "spend_rows";
type Metric = { key: string; shape: Shape; labels?: string; ar: string; en: string };
type Snapshot = Record<string, unknown>;
type Cell = string | number | null;
type Table = { head: string[]; rows: Cell[][] };
type BarRow = { label: string; value: number; over?: boolean };
type SpendRow = { label: string; currency: string; value: number; over?: boolean; hours?: number | null; budget?: number | null };
type Builder = { id: string | null; name: string; description: string; shared: boolean; widgets: Widget[] };
type LabelSet = Record<string, { ar: string; en: string }>;
type DistRow = { key: string; count: number };
type MonthRow = { month: string; count: number };

const tr = (ar: boolean, a: string, e: string) => (ar ? a : e);
const locOf = (lang: Lang) => (lang === "ar" ? "ar-EG" : "en-GB");

const PRIORITY: LabelSet = {
  low: { ar: "منخفضة", en: "Low" },
  normal: { ar: "عادية", en: "Normal" },
  high: { ar: "عالية", en: "High" },
  critical: { ar: "حرجة", en: "Critical" },
  urgent: { ar: "عاجلة", en: "Urgent" },
};
const LABELS: Record<string, LabelSet> = {
  priority: PRIORITY,
  requestStatus: {
    submitted: { ar: "مُقدَّم", en: "Submitted" },
    under_review: { ar: "قيد المراجعة", en: "Under review" },
    awaiting_information: { ar: "بانتظار معلومات", en: "Awaiting information" },
    pending_approval: { ar: "بانتظار الاعتماد", en: "Pending approval" },
    approved: { ar: "معتمد", en: "Approved" },
    rejected: { ar: "مرفوض", en: "Rejected" },
    completed: { ar: "مكتمل", en: "Completed" },
    cancelled: { ar: "ملغى", en: "Cancelled" },
  },
  contractStatus: {
    draft: { ar: "مسودة", en: "Draft" },
    in_review: { ar: "قيد المراجعة", en: "In review" },
    approved: { ar: "معتمد", en: "Approved" },
    signed: { ar: "موقّع", en: "Signed" },
    active: { ar: "سارٍ", en: "Active" },
    expired: { ar: "منتهٍ", en: "Expired" },
    terminated: { ar: "مفسوخ", en: "Terminated" },
    archived: { ar: "مؤرشف", en: "Archived" },
  },
  matterStatus: {
    open: { ar: "مفتوحة", en: "Open" },
    pending: { ar: "معلّقة", en: "Pending" },
    on_hold: { ar: "موقوفة", en: "On hold" },
    closed: { ar: "مغلقة", en: "Closed" },
    archived: { ar: "مؤرشفة", en: "Archived" },
  },
  obligationStatus: {
    open: { ar: "مفتوح", en: "Open" },
    in_progress: { ar: "قيد التنفيذ", en: "In progress" },
    completed: { ar: "مكتمل", en: "Completed" },
    cancelled: { ar: "ملغى", en: "Cancelled" },
  },
  classification: {
    public: { ar: "عام", en: "Public" },
    internal: { ar: "داخلي", en: "Internal" },
    confidential: { ar: "سري", en: "Confidential" },
    restricted: { ar: "مقيّد", en: "Restricted" },
    highly_restricted: { ar: "مقيّد للغاية", en: "Highly restricted" },
  },
  expiry: {
    overdue: { ar: "تجاوزت تاريخ الانتهاء", en: "Past end date" },
    d30: { ar: "خلال 30 يوماً", en: "Within 30 days" },
    d60: { ar: "بعد 31 – 60 يوماً", en: "31 – 60 days" },
    d90: { ar: "بعد 61 – 90 يوماً", en: "61 – 90 days" },
  },
};

type KpiDef = { k: string; ar: string; en: string; bad?: boolean; dec?: number };
const KPI_LABELS: Record<string, KpiDef[]> = {
  "requests.kpis": [
    { k: "total_in_period", ar: "طلبات الفترة", en: "Requests in period" },
    { k: "open_now", ar: "مفتوحة الآن", en: "Open now" },
    { k: "overdue_now", ar: "متأخرة الآن", en: "Overdue now", bad: true },
    { k: "avg_resolution_days", ar: "متوسط أيام الإنجاز", en: "Avg. days to complete", dec: 1 },
  ],
  "contracts.kpis": [
    { k: "total_in_period", ar: "عقود الفترة", en: "Contracts in period" },
    { k: "active_now", ar: "موقّعة/سارية الآن", en: "Signed / active now" },
    { k: "expiring_90", ar: "تنتهي خلال 90 يوماً", en: "Expiring in 90 days" },
    { k: "past_end_date", ar: "تجاوزت تاريخ الانتهاء", en: "Past end date", bad: true },
  ],
  "matters.kpis": [
    { k: "opened_in_period", ar: "قضايا فُتحت في الفترة", en: "Matters opened" },
    { k: "open_now", ar: "نشطة الآن", en: "Active now" },
    { k: "closed_in_period", ar: "أُغلقت في الفترة", en: "Closed in period" },
    { k: "avg_days_to_close", ar: "متوسط أيام الإغلاق", en: "Avg. days to close", dec: 1 },
    { k: "hearings_30d", ar: "جلسات خلال 30 يوماً", en: "Hearings in 30 days" },
  ],
  "obligations.kpis": [
    { k: "open_now", ar: "التزامات مفتوحة", en: "Open obligations" },
    { k: "overdue_now", ar: "متأخرة", en: "Overdue", bad: true },
    { k: "due_30", ar: "تستحق خلال 30 يوماً", en: "Due in 30 days" },
    { k: "completed_in_period", ar: "أُنجزت في الفترة", en: "Completed in period" },
  ],
  "investigations.kpis": [
    { k: "opened_in_period", ar: "تحقيقات الفترة", en: "Investigations in period" },
    { k: "open_now", ar: "مفتوحة الآن", en: "Open now" },
    { k: "decision_pending_now", ar: "بانتظار القرار", en: "Awaiting decision" },
    { k: "appeals_pending", ar: "تظلمات معلّقة", en: "Pending appeals" },
  ],
  "governance.kpis": [
    { k: "entities_active", ar: "كيانات نشطة", en: "Active entities" },
    { k: "licences_expiring_90", ar: "تراخيص تنتهي خلال 90 يوماً", en: "Licences expiring in 90 days" },
    { k: "licences_expired", ar: "تراخيص منتهية", en: "Expired licences", bad: true },
    { k: "meetings_30d", ar: "اجتماعات خلال 30 يوماً", en: "Meetings in 30 days" },
  ],
  "documents.kpis": [
    { k: "total", ar: "إجمالي المستندات", en: "Total documents" },
    { k: "uploaded_in_period", ar: "رُفعت في الفترة", en: "Uploaded in period" },
    { k: "legal_hold", ar: "تحت التجميد القانوني", en: "Under legal hold" },
    { k: "retention_due_90", ar: "تنتهي مدة احتفاظها خلال 90 يوماً", en: "Retention ends in 90 days" },
  ],
};

const SECTION_TITLES: Record<string, { ar: string; en: string }> = {
  requests: { ar: "الطلبات القانونية", en: "Legal requests" },
  contracts: { ar: "العقود", en: "Contracts" },
  matters: { ar: "القضايا", en: "Matters" },
  spend: { ar: "الإنفاق القانوني", en: "Legal spend" },
  obligations: { ar: "الالتزامات", en: "Obligations" },
  investigations: { ar: "التحقيقات (أعداد فقط)", en: "Investigations (counts only)" },
  governance: { ar: "الحوكمة", en: "Governance" },
  documents: { ar: "المستندات", en: "Documents" },
};
const SECTION_ORDER = ["requests", "contracts", "matters", "spend", "obligations", "investigations", "governance", "documents"];

const METRICS: Metric[] = [
  { key: "requests.kpis", shape: "kpi", ar: "مؤشرات الطلبات القانونية", en: "Legal requests KPIs" },
  { key: "requests.by_status", shape: "dist", labels: "requestStatus", ar: "الطلبات حسب الحالة", en: "Requests by status" },
  { key: "requests.by_type", shape: "dist", ar: "الطلبات حسب النوع", en: "Requests by type" },
  { key: "requests.by_urgency", shape: "dist", labels: "priority", ar: "الطلبات حسب الاستعجال", en: "Requests by urgency" },
  { key: "requests.by_month", shape: "month", ar: "الطلبات المستلمة شهرياً", en: "Requests received per month" },
  { key: "contracts.kpis", shape: "kpi", ar: "مؤشرات العقود", en: "Contracts KPIs" },
  { key: "contracts.by_status", shape: "dist", labels: "contractStatus", ar: "العقود حسب الحالة", en: "Contracts by status" },
  { key: "contracts.by_type", shape: "dist", ar: "العقود حسب النوع", en: "Contracts by type" },
  { key: "contracts.by_month", shape: "month", ar: "العقود المُنشأة شهرياً", en: "Contracts created per month" },
  { key: "contracts.expiry", shape: "dist", labels: "expiry", ar: "العقود السارية حسب قرب الانتهاء", en: "Active contracts by time to expiry" },
  { key: "contracts.value_by_currency", shape: "currency", ar: "قيمة العقود الموقّعة/السارية حسب العملة", en: "Signed / active contract value by currency" },
  { key: "matters.kpis", shape: "kpi", ar: "مؤشرات القضايا", en: "Matters KPIs" },
  { key: "matters.by_status", shape: "dist", labels: "matterStatus", ar: "القضايا حسب الحالة", en: "Matters by status" },
  { key: "matters.by_type", shape: "dist", ar: "القضايا حسب النوع", en: "Matters by type" },
  { key: "matters.by_priority", shape: "dist", labels: "priority", ar: "القضايا حسب الأولوية", en: "Matters by priority" },
  { key: "matters.by_month", shape: "month", ar: "القضايا المفتوحة شهرياً", en: "Matters opened per month" },
  { key: "spend.totals", shape: "spend_totals", ar: "ملخص الإنفاق حسب العملة", en: "Spend summary by currency" },
  { key: "spend.by_month", shape: "spend_rows", ar: "الإنفاق حسب الشهر", en: "Spend by month" },
  { key: "spend.by_category", shape: "spend_rows", ar: "الإنفاق حسب التصنيف", en: "Spend by category" },
  { key: "spend.by_matter", shape: "spend_rows", ar: "الإنفاق حسب القضية", en: "Spend by matter" },
  { key: "spend.by_counsel", shape: "spend_rows", ar: "الإنفاق حسب المحامي الخارجي", en: "Spend by outside counsel" },
  { key: "obligations.kpis", shape: "kpi", ar: "مؤشرات الالتزامات", en: "Obligations KPIs" },
  { key: "obligations.by_status", shape: "dist", labels: "obligationStatus", ar: "الالتزامات حسب الحالة (بتاريخ الاستحقاق)", en: "Obligations by status (by due date)" },
  { key: "obligations.by_type", shape: "dist", ar: "الالتزامات حسب النوع", en: "Obligations by type" },
  { key: "obligations.by_priority", shape: "dist", labels: "priority", ar: "الالتزامات حسب الأولوية", en: "Obligations by priority" },
  { key: "investigations.kpis", shape: "kpi", ar: "مؤشرات التحقيقات", en: "Investigations KPIs" },
  { key: "investigations.by_status", shape: "dist", ar: "التحقيقات حسب الحالة", en: "Investigations by status" },
  { key: "governance.kpis", shape: "kpi", ar: "مؤشرات الحوكمة", en: "Governance KPIs" },
  { key: "documents.kpis", shape: "kpi", ar: "مؤشرات المستندات", en: "Documents KPIs" },
  { key: "documents.by_classification", shape: "dist", labels: "classification", ar: "المستندات حسب التصنيف", en: "Documents by classification" },
];
const METRIC_BY_KEY: Record<string, Metric> = Object.fromEntries(METRICS.map((m) => [m.key, m]));
const sectionOf = (key: string) => key.split(".")[0];

const DEFAULT_WIDGETS: Widget[] = [
  { id: "d1", metric: "requests.kpis" },
  { id: "d2", metric: "contracts.kpis" },
  { id: "d3", metric: "matters.kpis" },
  { id: "d4", metric: "obligations.kpis" },
  { id: "d5", metric: "requests.by_status", viz: "donut" },
  { id: "d6", metric: "contracts.expiry", viz: "bar" },
  { id: "d7", metric: "matters.by_status", viz: "donut" },
  { id: "d8", metric: "obligations.by_status", viz: "bar" },
  { id: "d9", metric: "requests.by_month", viz: "columns", size: "full" },
  { id: "d10", metric: "spend.by_month", viz: "bar", size: "full" },
  { id: "d11", metric: "investigations.kpis" },
  { id: "d12", metric: "governance.kpis" },
];

function vizOptions(shape: Shape): { v: Viz; ar: string; en: string }[] {
  const table = { v: "table" as Viz, ar: "جدول", en: "Table" };
  switch (shape) {
    case "kpi":
      return [{ v: "auto", ar: "بطاقات", en: "Tiles" }, table];
    case "dist":
      return [{ v: "bar", ar: "أشرطة", en: "Bars" }, { v: "donut", ar: "دائري", en: "Donut" }, table];
    case "month":
      return [{ v: "columns", ar: "أعمدة", en: "Columns" }, table];
    case "spend_rows":
      return [{ v: "bar", ar: "أشرطة", en: "Bars" }, table];
    default:
      return [table];
  }
}

function labelFor(set: string | undefined, key: string, ar: boolean): string {
  const hit = set ? LABELS[set]?.[key] : undefined;
  if (hit) return ar ? hit.ar : hit.en;
  return key.replace(/_/g, " ");
}
function monthLabel(iso: string, loc: string): string {
  return new Date(iso + "T00:00:00Z").toLocaleDateString(loc, { month: "short", year: "2-digit", timeZone: "UTC" });
}
function fmt(n: number | null | undefined, loc: string, dec = 0): string {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
  return Number(n).toLocaleString(loc, { maximumFractionDigits: dec });
}
function seriesOf(snap: Snapshot | null, metric: string): unknown {
  if (!snap) return undefined;
  const [section, name] = metric.split(".");
  const sec = snap[section] as Record<string, unknown> | undefined;
  return sec ? sec[name] : undefined;
}

function spendRows(key: string, data: unknown, lang: Lang, raw: boolean): SpendRow[] {
  const loc = locOf(lang);
  let arr = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
  if (key === "spend.by_month") {
    arr = arr.slice().sort((a, b) => String(a.mth).localeCompare(String(b.mth)));
    return arr.map((r) => ({ label: raw ? String(r.mth).slice(0, 7) : monthLabel(String(r.mth), loc), currency: String(r.currency), value: Number(r.total) }));
  }
  if (key === "spend.by_category") {
    return arr.map((r) => ({ label: EXPENSE_CATEGORIES[String(r.category)]?.[lang] ?? String(r.category), currency: String(r.currency), value: Number(r.total) }));
  }
  if (key === "spend.by_matter") {
    return arr.map((r) => {
      const value = Number(r.total);
      const budget = r.budget === null || r.budget === undefined ? null : Number(r.budget);
      return { label: String(r.title), currency: String(r.currency), value, hours: Number(r.hours), budget, over: budget !== null && r.budget_currency === r.currency && value > budget };
    });
  }
  return arr.map((r) => ({ label: String(r.name), currency: String(r.currency), value: Number(r.total), hours: Number(r.hours) }));
}

function tabulate(m: Metric, data: unknown, ar: boolean, lang: Lang, raw: boolean): Table {
  const t = (a: string, e: string) => tr(ar, a, e);
  const loc = locOf(lang);
  if (m.shape === "kpi") {
    const o = (data ?? {}) as Record<string, number | null>;
    return { head: [t("المؤشر", "Indicator"), t("القيمة", "Value")], rows: (KPI_LABELS[m.key] ?? []).map((d): Cell[] => [ar ? d.ar : d.en, o[d.k] ?? null]) };
  }
  if (m.shape === "dist") {
    const rows = (Array.isArray(data) ? (data as DistRow[]) : []).map((r): Cell[] => [labelFor(m.labels, r.key, ar), Number(r.count)]);
    return { head: [t("البند", "Item"), t("العدد", "Count")], rows };
  }
  if (m.shape === "month") {
    const rows = (Array.isArray(data) ? (data as MonthRow[]) : []).map((r): Cell[] => [raw ? r.month.slice(0, 7) : monthLabel(r.month, loc), Number(r.count)]);
    return { head: [t("الشهر", "Month"), t("العدد", "Count")], rows };
  }
  if (m.shape === "currency") {
    const rows = (Array.isArray(data) ? (data as { currency: string; total: number; count: number }[]) : []).map((r): Cell[] => [r.currency, Number(r.total), Number(r.count)]);
    return { head: [t("العملة", "Currency"), t("إجمالي القيمة", "Total value"), t("عدد العقود", "Contracts")], rows };
  }
  if (m.shape === "spend_totals") {
    const rows = (Array.isArray(data) ? (data as { currency: string; total: number; expenses: number; time_cost: number; hours: number }[]) : []).map((r): Cell[] => [r.currency, Number(r.total), Number(r.expenses), Number(r.time_cost), Number(r.hours)]);
    return { head: [t("العملة", "Currency"), t("الإجمالي", "Total"), t("مصروفات معتمدة", "Approved expenses"), t("تكلفة الوقت", "Time cost"), t("الساعات", "Hours")], rows };
  }
  const rs = spendRows(m.key, data, lang, raw);
  if (m.key === "spend.by_matter") {
    return { head: [t("القضية", "Matter"), t("العملة", "Currency"), t("الإجمالي", "Total"), t("الساعات", "Hours"), t("الميزانية", "Budget")], rows: rs.map((r): Cell[] => [r.label, r.currency, r.value, r.hours ?? null, r.budget ?? null]) };
  }
  if (m.key === "spend.by_counsel") {
    return { head: [t("المحامي الخارجي", "Outside counsel"), t("العملة", "Currency"), t("الإجمالي", "Total"), t("الساعات", "Hours")], rows: rs.map((r): Cell[] => [r.label, r.currency, r.value, r.hours ?? null]) };
  }
  return { head: [m.key === "spend.by_month" ? t("الشهر", "Month") : t("التصنيف", "Category"), t("العملة", "Currency"), t("الإجمالي", "Total")], rows: rs.map((r): Cell[] => [r.label, r.currency, r.value]) };
}

function BarList({ rows, loc, unit }: { rows: BarRow[]; loc: string; unit?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div>
      {rows.map((r, i) => (
        <div className="rp-bar" key={i}>
          <span title={r.label}>{r.label}</span>
          <div className="rp-track"><i className={r.over ? "over" : ""} style={{ width: Math.max(2, (r.value / max) * 100) + "%" }} /></div>
          <em>{fmt(r.value, loc)}{unit ? " " + unit : ""}</em>
        </div>
      ))}
    </div>
  );
}

function Columns({ rows, loc }: { rows: BarRow[]; loc: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="rp-cols">
      {rows.map((r, i) => (
        <div className="rp-col" key={i} title={`${r.label}: ${fmt(r.value, loc)}`}>
          <b>{r.value > 0 ? fmt(r.value, loc) : ""}</b>
          <div className="rp-colbar"><i style={{ height: Math.max(r.value > 0 ? 4 : 1, (r.value / max) * 100) + "%" }} /></div>
          <small>{r.label}</small>
        </div>
      ))}
    </div>
  );
}

function Donut({ rows, loc, other }: { rows: BarRow[]; loc: string; other: string }) {
  const sorted = rows.slice().sort((a, b) => b.value - a.value);
  const head = sorted.slice(0, 7);
  const rest = sorted.slice(7).reduce((s, r) => s + r.value, 0);
  const parts = rest > 0 ? [...head, { label: other, value: rest }] : head;
  const total = parts.reduce((s, r) => s + r.value, 0);
  let acc = 0;
  return (
    <div className="rp-donut">
      <svg viewBox="0 0 42 42" role="img" aria-label={parts.map((p) => `${p.label}: ${p.value}`).join(", ")}>
        <circle className="rp-ring" cx="21" cy="21" r="15.9155" fill="none" strokeWidth="6" />
        {parts.map((p, i) => {
          const pct = (p.value / total) * 100;
          const seg = <circle key={i} className={"rp-seg s" + (i % 8)} cx="21" cy="21" r="15.9155" fill="none" strokeWidth="6" strokeDasharray={`${pct} ${100 - pct}`} strokeDashoffset={25 - acc} />;
          acc += pct;
          return seg;
        })}
        <text x="21" y="23.5">{fmt(total, loc)}</text>
      </svg>
      <ul className="rp-legend">
        {parts.map((p, i) => (
          <li key={i}><i className={"s" + (i % 8)} /><span>{p.label}</span><em>{fmt(p.value, loc)} ({Math.round((p.value / total) * 100)}%)</em></li>
        ))}
      </ul>
    </div>
  );
}

function DataTable({ table, loc }: { table: Table; loc: string }) {
  return (
    <div className="rp-tablewrap">
      <table className="rp-table">
        <thead><tr>{table.head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>
          {table.rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} className={typeof c === "number" ? "num" : undefined}>{typeof c === "number" ? fmt(c, loc, 2) : c ?? "—"}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WidgetBody({ m, w, data, ar, lang }: { m: Metric; w: Widget; data: unknown; ar: boolean; lang: Lang }) {
  const loc = locOf(lang);
  const viz = w.viz ?? "auto";
  const empty = <div className="dash-empty">{tr(ar, "لا توجد بيانات في هذه الفترة.", "No data in this period.")}</div>;
  if (data === undefined || data === null) return empty;
  if (m.shape === "kpi") {
    if (viz === "table") return <DataTable table={tabulate(m, data, ar, lang, false)} loc={loc} />;
    const o = data as Record<string, number | null>;
    return (
      <div className="rp-kpis">
        {(KPI_LABELS[m.key] ?? []).map((d) => (
          <div className={"rp-kpi" + (d.bad && Number(o[d.k] ?? 0) > 0 ? " bad" : "")} key={d.k}>
            <small>{ar ? d.ar : d.en}</small>
            <b>{fmt(o[d.k], loc, d.dec ?? 0)}</b>
          </div>
        ))}
      </div>
    );
  }
  if (m.shape === "dist") {
    const rows = (Array.isArray(data) ? (data as DistRow[]) : []).map((r) => ({ label: labelFor(m.labels, r.key, ar), value: Number(r.count) }));
    if (rows.length === 0 || rows.every((r) => r.value === 0)) return empty;
    if (viz === "table") return <DataTable table={tabulate(m, data, ar, lang, false)} loc={loc} />;
    if (viz === "donut") return <Donut rows={rows} loc={loc} other={tr(ar, "أخرى", "Other")} />;
    return <BarList rows={rows} loc={loc} />;
  }
  if (m.shape === "month") {
    const src = Array.isArray(data) ? (data as MonthRow[]) : [];
    if (src.length === 0 || src.every((r) => Number(r.count) === 0)) return empty;
    if (viz === "table") return <DataTable table={tabulate(m, data, ar, lang, false)} loc={loc} />;
    return <Columns rows={src.map((r) => ({ label: monthLabel(r.month, loc), value: Number(r.count) }))} loc={loc} />;
  }
  const table = tabulate(m, data, ar, lang, false);
  if (table.rows.length === 0) return empty;
  if (m.shape !== "spend_rows" || viz === "table") return <DataTable table={table} loc={loc} />;
  const rows = spendRows(m.key, data, lang, false);
  const currencies = Array.from(new Set(rows.map((r) => r.currency)));
  return (
    <div>
      {currencies.map((c) => {
        let list = rows.filter((r) => r.currency === c);
        if (m.key !== "spend.by_month") list = list.sort((a, b) => b.value - a.value).slice(0, 12);
        return (
          <div key={c}>
            {currencies.length > 1 && <h4>{c}</h4>}
            <BarList rows={list} loc={loc} unit={c} />
          </div>
        );
      })}
    </div>
  );
}

function WidgetCard({ w, snap, ar, lang }: { w: Widget; snap: Snapshot; ar: boolean; lang: Lang }) {
  const m = METRIC_BY_KEY[w.metric];
  if (!m) return null;
  const available = Boolean(snap[sectionOf(w.metric)]);
  const size: Size = w.size ?? (m.shape === "kpi" ? "full" : "half");
  return (
    <section className={"rp-w" + (size === "full" ? " full" : "")}>
      <h3>{ar ? m.ar : m.en}</h3>
      {available ? <WidgetBody m={m} w={w} data={seriesOf(snap, w.metric)} ar={ar} lang={lang} /> : <p className="rp-unavail">{tr(ar, "غير متاح لدورك الحالي.", "Not available for your role.")}</p>}
    </section>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
const isoLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function presetRange(p: string): [string, string] {
  const n = new Date();
  const y = n.getFullYear();
  const mo = n.getMonth();
  const today = isoLocal(n);
  if (p === "month") return [isoLocal(new Date(y, mo, 1)), today];
  if (p === "quarter") return [isoLocal(new Date(y, Math.floor(mo / 3) * 3, 1)), today];
  if (p === "last12") return [isoLocal(new Date(y, mo - 11, 1)), today];
  if (p === "last5") return [isoLocal(new Date(y - 4, 0, 1)), today];
  return [isoLocal(new Date(y, 0, 1)), today];
}
const newId = () => "w" + Math.random().toString(36).slice(2, 8);

function friendly(ar: boolean, code: string | undefined, message: string): string {
  if (code === "42501") return tr(ar, "ليس لديك صلاحية لهذه العملية.", "You do not have permission for this action.");
  if (code === "22023") return tr(ar, "إعدادات غير صالحة (تحقق من الفترة: الحد الأقصى 5 سنوات، أو من عناصر اللوحة).", "Invalid settings (check the period: 5 years maximum, or the dashboard widgets).");
  if (code === "P0002") return tr(ar, "اللوحة غير موجودة أو لا تملك صلاحية تعديلها.", "Dashboard not found or you cannot modify it.");
  if (code === "54000") return tr(ar, "بلغت الحد الأقصى (20 لوحة لكل عضو).", "Limit reached (20 dashboards per member).");
  if (code === "23514") return tr(ar, "اسم اللوحة يجب ألا يقل عن حرفين.", "The dashboard name must be at least 2 characters.");
  return message;
}

export default function Reports({ organizationId, userId, role, lang }: { organizationId: string; userId: string; role: string; lang: Lang }) {
  const ar = lang === "ar";
  const t = (a: string, e: string) => tr(ar, a, e);
  const supabase = useMemo(() => createClient(), []);

  const [[from, to], setRange] = useState<[string, string]>(() => presetRange("year"));
  const [preset, setPreset] = useState("year");
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dashes, setDashes] = useState<DashRow[]>([]);
  const [active, setActive] = useState("default");
  const [builder, setBuilder] = useState<Builder | null>(null);
  const [addMetric, setAddMetric] = useState("");
  const [saving, setSaving] = useState(false);

  const loadSnap = useCallback(async () => {
    setError("");
    const days = (Date.parse(to) - Date.parse(from)) / 86400000;
    if (!(days >= 0) || days > 1830) {
      setError(tr(ar, "الفترة غير صالحة (تاريخ البداية قبل النهاية، والحد الأقصى 5 سنوات).", "Invalid period (start before end, 5 years maximum)."));
      return;
    }
    setLoading(true);
    const { data, error: err } = await supabase.rpc("report_snapshot", { p_org: organizationId, p_from: from, p_to: to });
    if (err) setError(friendly(ar, err.code, err.message));
    else setSnap(data as Snapshot);
    setLoading(false);
  }, [organizationId, from, to, supabase, ar]);

  const loadDash = useCallback(async () => {
    const { data, error: err } = await supabase
      .from("report_dashboards")
      .select("id,owner_user_id,name,description,widgets,is_shared")
      .eq("organization_id", organizationId)
      .order("updated_at", { ascending: false });
    if (!err) setDashes(((data ?? []) as DashRow[]).map((d) => ({ ...d, widgets: Array.isArray(d.widgets) ? d.widgets : [] })));
  }, [organizationId, supabase]);

  useEffect(() => {
    void loadSnap();
  }, [loadSnap]);
  useEffect(() => {
    void loadDash();
  }, [loadDash]);

  const current = active === "default" ? null : dashes.find((d) => d.id === active) ?? null;
  const visibleDefaults = DEFAULT_WIDGETS.filter((w) => snap && snap[sectionOf(w.metric)]);
  const shown: Widget[] = builder ? builder.widgets : current ? current.widgets : visibleDefaults;
  const title = builder ? builder.name.trim() || t("لوحة جديدة", "New dashboard") : current ? current.name : t("نظرة عامة", "Overview");
  const availableMetrics = METRICS.filter((m) => snap && snap[sectionOf(m.key)]);
  const canEdit = current !== null && current.owner_user_id === userId;
  const canDelete = current !== null && (current.owner_user_id === userId || (current.is_shared && (role === "owner" || role === "admin")));

  function pickPreset(p: string) {
    setPreset(p);
    setRange(presetRange(p));
  }
  function startNew() {
    setBuilder({ id: null, name: "", description: "", shared: false, widgets: visibleDefaults.map((w) => ({ ...w, id: newId() })) });
  }
  function startEdit() {
    if (!current) return;
    setBuilder({ id: current.id, name: current.name, description: current.description ?? "", shared: current.is_shared, widgets: current.widgets.map((w) => ({ ...w })) });
  }
  function patchWidget(i: number, patch: Partial<Widget>) {
    setBuilder((b) => (b ? { ...b, widgets: b.widgets.map((w, k) => (k === i ? { ...w, ...patch } : w)) } : b));
  }
  function moveWidget(i: number, dir: -1 | 1) {
    setBuilder((b) => {
      if (!b) return b;
      const j = i + dir;
      if (j < 0 || j >= b.widgets.length) return b;
      const list = b.widgets.slice();
      [list[i], list[j]] = [list[j], list[i]];
      return { ...b, widgets: list };
    });
  }
  function removeWidget(i: number) {
    setBuilder((b) => (b ? { ...b, widgets: b.widgets.filter((_, k) => k !== i) } : b));
  }
  function addWidget() {
    if (!builder || !addMetric || builder.widgets.length >= 24) return;
    setBuilder({ ...builder, widgets: [...builder.widgets, { id: newId(), metric: addMetric }] });
    setAddMetric("");
  }

  async function saveBuilder() {
    if (!builder) return;
    if (builder.name.trim().length < 2) {
      setError(t("اسم اللوحة يجب ألا يقل عن حرفين.", "The dashboard name must be at least 2 characters."));
      return;
    }
    setSaving(true);
    setError("");
    const widgets = builder.widgets.map((w) => ({ id: w.id, metric: w.metric, viz: w.viz ?? "auto", size: w.size ?? (METRIC_BY_KEY[w.metric]?.shape === "kpi" ? "full" : "half") }));
    const { data, error: err } = await supabase.rpc("save_report_dashboard", {
      p_org: organizationId,
      p_id: builder.id,
      p_name: builder.name.trim(),
      p_description: builder.description.trim() || null,
      p_widgets: widgets,
      p_shared: builder.shared,
    });
    if (err) setError(friendly(ar, err.code, err.message));
    else {
      await loadDash();
      setActive(String(data));
      setBuilder(null);
    }
    setSaving(false);
  }

  async function removeDash() {
    if (!current) return;
    if (!window.confirm(t("حذف هذه اللوحة نهائياً؟ (لن تتأثر البيانات، فاللوحة إعدادات عرض فقط)", "Delete this dashboard permanently? (Data is not affected; a dashboard only stores display settings.)"))) return;
    setError("");
    const { error: err } = await supabase.rpc("delete_report_dashboard", { p_org: organizationId, p_id: current.id });
    if (err) setError(friendly(ar, err.code, err.message));
    else {
      setActive("default");
      await loadDash();
    }
  }

  function exportCsv() {
    if (!snap) return;
    const esc = (v: Cell) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines: string[] = [[title, from, to].map(esc).join(",")];
    for (const w of shown) {
      const m = METRIC_BY_KEY[w.metric];
      if (!m || !snap[sectionOf(w.metric)]) continue;
      const data = seriesOf(snap, w.metric);
      if (data === undefined || data === null) continue;
      const tb = tabulate(m, data, ar, lang, true);
      lines.push("", esc(ar ? m.ar : m.en), tb.head.map(esc).join(","));
      for (const r of tb.rows) lines.push(r.map(esc).join(","));
    }
    const blob = new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `report-${from}-to-${to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const presets: [string, string, string][] = [
    ["month", "هذا الشهر", "This month"],
    ["quarter", "هذا الربع", "This quarter"],
    ["year", "هذه السنة", "This year"],
    ["last12", "آخر 12 شهراً", "Last 12 months"],
    ["last5", "آخر 5 سنوات", "Last 5 years"],
  ];

  return (
    <div className="rp-root">
      <div className="people-head">
        <div>
          <div className="people-kicker">{t("التقارير والتحليلات", "REPORTS & ANALYTICS")}</div>
          <h1>{t("التقارير ولوحات التحليلات", "Reports & analytics dashboards")}</h1>
          <p className="people-sub">
            {t(
              "مؤشرات مجمّعة من بيانات مؤسستك بحسب صلاحيات دورك. المؤشرات المعنونة «الآن» تعكس الوضع الحالي بغض النظر عن الفترة، وبقية المؤشرات تخضع للفترة المحددة (تاريخ الإنشاء أو الفتح أو الاستحقاق حسب نوع السجل). التجميع الشهري بتوقيت UTC. يمكنك بناء لوحاتك الخاصة ومشاركتها مع زملائك (تُشارَك إعدادات العرض فقط، ويرى كل عضو البيانات التي يسمح بها دوره).",
              "Aggregated indicators from your organization's data, according to your role. Indicators marked “now” show the current state regardless of the period; the rest follow the selected period (creation, opening or due date depending on the record). Monthly grouping uses UTC. Build your own dashboards and share them with colleagues (only display settings are shared; each member sees the data their role allows).",
            )}
          </p>
        </div>
        <div className="rp-actions">
          <button type="button" className="btn-ghost" onClick={exportCsv} disabled={!snap}>{t("تصدير CSV", "Export CSV")}</button>
          <button type="button" className="btn-ghost" onClick={() => window.print()}>{t("طباعة", "Print")}</button>
        </div>
      </div>

      {error && <p className="note-err" role="alert">{error}</p>}

      <div className="panel-block rp-tools">
        <div className="rp-pills" role="tablist" aria-label={t("اللوحات", "Dashboards")}>
          <button type="button" role="tab" aria-selected={active === "default" && !builder} className={"rp-pill" + (active === "default" && !builder ? " active" : "")} onClick={() => { setBuilder(null); setActive("default"); }}>{t("نظرة عامة", "Overview")}</button>
          {dashes.map((d) => (
            <button type="button" role="tab" aria-selected={active === d.id && !builder} key={d.id} className={"rp-pill" + (active === d.id && !builder ? " active" : "")} onClick={() => { setBuilder(null); setActive(d.id); }}>
              {d.name}{d.is_shared ? (d.owner_user_id === userId ? " ⇄" : " ●") : ""}
            </button>
          ))}
          <button type="button" className="rp-pill add" onClick={startNew} disabled={!snap}>{t("+ لوحة جديدة", "+ New dashboard")}</button>
        </div>
        <div className="filter-row">
          <label>{t("من تاريخ", "From")}<input type="date" value={from} max={to} onChange={(e) => { setPreset("custom"); setRange([e.target.value, to]); }} /></label>
          <label>{t("إلى تاريخ", "To")}<input type="date" value={to} min={from} onChange={(e) => { setPreset("custom"); setRange([from, e.target.value]); }} /></label>
          <div className="rp-presets">
            {presets.map(([k, a, e]) => (
              <button type="button" key={k} className={"btn-ghost" + (preset === k ? " active" : "")} aria-pressed={preset === k} onClick={() => pickPreset(k)}>{t(a, e)}</button>
            ))}
          </div>
        </div>
        <p className="muted-note" style={{ margin: 0 }}>{t("⇄ لوحة مشاركة منك · ● لوحة مشاركة من زميل", "⇄ shared by you · ● shared by a colleague")}</p>
      </div>

      {builder && (
        <section className="panel-block rp-builder">
          <h2>{builder.id ? t("تعديل اللوحة", "Edit dashboard") : t("لوحة جديدة", "New dashboard")}</h2>
          <div className="form-grid">
            <label>{t("اسم اللوحة *", "Dashboard name *")}<input maxLength={120} value={builder.name} onChange={(e) => setBuilder({ ...builder, name: e.target.value })} /></label>
            <label>{t("وصف (اختياري)", "Description (optional)")}<input maxLength={500} value={builder.description} onChange={(e) => setBuilder({ ...builder, description: e.target.value })} /></label>
            <label className="wide" style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input type="checkbox" checked={builder.shared} onChange={(e) => setBuilder({ ...builder, shared: e.target.checked })} />
              <span>{t("مشاركة اللوحة مع أعضاء المؤسسة المخوّلين بالتقارير (تُشارَك الإعدادات فقط؛ كل عضو يرى البيانات التي يسمح بها دوره)", "Share with report-enabled members of the organization (settings only; each member sees the data their role allows)")}</span>
            </label>
          </div>
          <div>
            {builder.widgets.length === 0 && <div className="dash-empty">{t("لا توجد عناصر. أضف عنصراً من القائمة أدناه.", "No widgets yet. Add one from the list below.")}</div>}
            {builder.widgets.map((w, i) => {
              const m = METRIC_BY_KEY[w.metric];
              const opts = m ? vizOptions(m.shape) : [];
              return (
                <div className="rp-wrow" key={w.id} style={{ marginBottom: 8 }}>
                  <b>{m ? (ar ? m.ar : m.en) : w.metric}</b>
                  {opts.length > 1 ? (
                    <select aria-label={t("طريقة العرض", "Visualization")} value={w.viz && w.viz !== "auto" ? w.viz : opts[0].v} onChange={(e) => patchWidget(i, { viz: e.target.value as Viz })}>
                      {opts.map((o) => <option key={o.v} value={o.v}>{ar ? o.ar : o.en}</option>)}
                    </select>
                  ) : <span />}
                  <select aria-label={t("الحجم", "Size")} value={w.size ?? (m?.shape === "kpi" ? "full" : "half")} onChange={(e) => patchWidget(i, { size: e.target.value as Size })}>
                    <option value="half">{t("نصف العرض", "Half width")}</option>
                    <option value="full">{t("عرض كامل", "Full width")}</option>
                  </select>
                  <span className="rp-mini">
                    <button type="button" className="btn-ghost" aria-label={t("أعلى", "Move up")} onClick={() => moveWidget(i, -1)} disabled={i === 0}>↑</button>
                    <button type="button" className="btn-ghost" aria-label={t("أسفل", "Move down")} onClick={() => moveWidget(i, 1)} disabled={i === builder.widgets.length - 1}>↓</button>
                    <button type="button" className="btn-ghost" aria-label={t("حذف", "Remove")} onClick={() => removeWidget(i)}>✕</button>
                  </span>
                </div>
              );
            })}
          </div>
          <div className="rp-add">
            <label>{t("إضافة عنصر", "Add widget")}
              <select value={addMetric} onChange={(e) => setAddMetric(e.target.value)}>
                <option value="">{t("— اختر مؤشراً —", "— choose a metric —")}</option>
                {SECTION_ORDER.map((s) => {
                  const list = availableMetrics.filter((m) => sectionOf(m.key) === s);
                  if (!list.length) return null;
                  return (
                    <optgroup key={s} label={ar ? SECTION_TITLES[s].ar : SECTION_TITLES[s].en}>
                      {list.map((m) => <option key={m.key} value={m.key}>{ar ? m.ar : m.en}</option>)}
                    </optgroup>
                  );
                })}
              </select>
            </label>
            <button type="button" className="btn-ghost" onClick={addWidget} disabled={!addMetric || builder.widgets.length >= 24}>{t("إضافة", "Add")}</button>
            <span className="muted-note">{builder.widgets.length}/24</span>
          </div>
          <div className="btn-row">
            <button type="button" className="btn-primary" disabled={saving} onClick={() => void saveBuilder()}>{t("حفظ اللوحة", "Save dashboard")}</button>
            <button type="button" className="btn-ghost" onClick={() => setBuilder(null)}>{t("إلغاء", "Cancel")}</button>
          </div>
        </section>
      )}

      <div className="rp-head2">
        <div>
          <h2>{builder ? t("معاينة: ", "Preview: ") + title : title}</h2>
          {!builder && current?.description && <p>{current.description}</p>}
        </div>
        {!builder && current && (
          <div className="btn-row" style={{ marginTop: 0 }}>
            {canEdit && <button type="button" className="btn-ghost" onClick={startEdit}>{t("تعديل", "Edit")}</button>}
            {canDelete && <button type="button" className="btn-ghost" onClick={() => void removeDash()}>{t("حذف", "Delete")}</button>}
          </div>
        )}
      </div>

      {loading && <div className="dash-empty">{t("جارٍ التحميل…", "Loading…")}</div>}
      {!loading && snap && shown.length === 0 && <div className="dash-empty">{t("لا توجد عناصر لعرضها.", "Nothing to show.")}</div>}
      {snap && (
        <div className="rp-grid">
          {shown.map((w) => <WidgetCard key={w.id} w={w} snap={snap} ar={ar} lang={lang} />)}
        </div>
      )}
      <p className="muted-note">{t("أرقام الإنفاق تعرض كل عملة منفصلة دون تحويل. التحقيقات تُعرض أعداداً فقط دون أي تفاصيل قضايا.", "Spend figures show each currency separately without conversion. Investigations are shown as counts only, never case details.")}</p>
    </div>
  );
}
