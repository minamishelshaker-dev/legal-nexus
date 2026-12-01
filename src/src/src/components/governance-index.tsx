"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Icon } from "@/components/icons";

type Entity = { id: string; name: string; entity_type: string | null; registration_number: string | null; country_code: string | null; status: string; parent_entity_id: string | null };
type Lic = { entity_id: string; expires_on: string | null; status: string };
type Mtg = { entity_id: string; scheduled_at: string; status: string };

const today = () => new Date().toISOString().slice(0, 10);
const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

export default function GovernanceIndex({ organizationId, lang }: { organizationId: string; lang: "ar" | "en" }) {
  const ar = lang === "ar";
  const t = (a: string, e: string) => (ar ? a : e);
  const supabase = useMemo(() => createClient(), []);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [lics, setLics] = useState<Lic[]>([]);
  const [mtgs, setMtgs] = useState<Mtg[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void (async () => {
      await supabase.rpc("refresh_governance_notifications", { p_org: organizationId });
      const [e, l, m] = await Promise.all([
        supabase.from("corporate_entities").select("id,name,entity_type,registration_number,country_code,status,parent_entity_id").eq("organization_id", organizationId).order("name"),
        supabase.from("entity_licenses").select("entity_id,expires_on,status").eq("organization_id", organizationId).not("expires_on", "is", null),
        supabase.from("board_meetings").select("entity_id,scheduled_at,status").eq("organization_id", organizationId).in("status", ["draft", "notice_sent"]).gte("scheduled_at", new Date().toISOString()),
      ]);
      if (!active) return;
      if (e.error) setError(e.error.message);
      else setEntities((e.data ?? []) as Entity[]);
      setLics((l.data ?? []) as Lic[]);
      setMtgs((m.data ?? []) as Mtg[]);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [organizationId, supabase]);

  const children = useMemo(() => {
    const map: Record<string, Entity[]> = {};
    for (const e of entities) (map[e.parent_entity_id ?? "root"] ??= []).push(e);
    return map;
  }, [entities]);

  const limit = inDays(60);
  const alertsFor = (id: string) => lics.filter((x) => x.entity_id === id && x.expires_on && x.expires_on <= limit && (x.status === "active" || x.status === "renewal_in_progress"));
  const expiredFor = (id: string) => alertsFor(id).filter((x) => (x.expires_on as string) < today()).length;
  const meetingsFor = (id: string) => mtgs.filter((x) => x.entity_id === id).length;
  const totalAlerts = entities.reduce((n, e) => n + alertsFor(e.id).length, 0);
  const totalMeetings = mtgs.length;

  function renderNode(e: Entity, depth = 0): React.ReactNode {
    const kids = children[e.id] ?? [];
    const a = alertsFor(e.id).length;
    const ex = expiredFor(e.id);
    const m = meetingsFor(e.id);
    return (
      <li key={e.id}>
        <Link href={`/workspace/governance/${e.id}`} className="gov-node">
          <span className="gov-main">
            <b>{e.name}</b>
            <small>{[e.entity_type, e.registration_number, e.country_code, kids.length ? t(`${kids.length} كيان تابع`, `${kids.length} subsidiaries`) : ""].filter(Boolean).join(" · ")}</small>
          </span>
          <span className="gov-badges">
            {ex > 0 && <span className="chip danger">{t(`${ex} منتهي`, `${ex} expired`)}</span>}
            {a - ex > 0 && <span className="chip warn">{t(`${a - ex} تنتهي قريباً`, `${a - ex} expiring`)}</span>}
            {m > 0 && <span className="chip gold">{t(`${m} اجتماع قادم`, `${m} upcoming meeting(s)`)}</span>}
            <span className={"chip " + (e.status === "active" ? "ok" : "")}>{e.status === "active" ? t("نشط", "Active") : e.status === "inactive" ? t("غير نشط", "Inactive") : t("مُصفّى", "Dissolved")}</span>
            <Icon name="arrow" size={14} />
          </span>
        </Link>
        {kids.length > 0 && <ul>{kids.map((k) => renderNode(k, depth + 1))}</ul>}
      </li>
    );
  }

  const roots = children["root"] ?? [];

  return (
    <div>
      <div className="people-head">
        <div>
          <div className="people-kicker">{t("الحوكمة", "GOVERNANCE")}</div>
          <h1>{t("الكيانات والحوكمة", "Entities & governance")}</h1>
          <p className="people-sub">{t("هيكل المجموعة وسجلات كل كيان: المديرون والمفوّضون والمساهمون والتراخيص والوكالات والاجتماعات والمحاضر والقرارات ومصفوفة التفويض.", "The group structure and each entity's registers: directors, signatories, shareholders, licences, powers of attorney, meetings, minutes, resolutions and the delegation matrix.")}</p>
        </div>
        <Link href="/workspace/organization" className="btn">
          <Icon name="plus" size={14} /> {t("إضافة كيان إلى الهيكل", "Add an entity to the structure")}
        </Link>
      </div>

      {error && <p className="note-err" role="alert">{error}</p>}

      <div className="gov-grid" style={{ marginBottom: 18 }}>
        <div className="gov-stat"><small>{t("الكيانات", "Entities")}</small><b>{entities.length}</b></div>
        <div className="gov-stat"><small>{t("تراخيص منتهية أو تنتهي خلال 60 يوماً", "Licences expired or expiring in 60 days")}</small><b style={{ color: totalAlerts ? "var(--warn)" : undefined }}>{totalAlerts}</b></div>
        <div className="gov-stat"><small>{t("اجتماعات قادمة", "Upcoming meetings")}</small><b>{totalMeetings}</b></div>
      </div>

      <section className="panel-block">
        <h2>{t("هيكل المجموعة", "Group structure")}</h2>
        <p className="lead">{t("اضغط على أي كيان لفتح سجلاته واجتماعاته. العلاقة بين الكيانات تُحدّد من صفحة «المؤسسة والهيكل».", "Open any entity to see its registers and meetings. Parent/child relationships are set on the Organization page.")}</p>
        {loading && <div className="dash-empty">{t("جارٍ التحميل…", "Loading…")}</div>}
        {!loading && entities.length === 0 && <div className="dash-empty">{t("لم تُضف كيانات بعد. أضف أول كيان قانوني من صفحة «المؤسسة والهيكل».", "No entities yet. Add your first legal entity on the Organization page.")}</div>}
        <ul className="gov-tree">{roots.map((r) => renderNode(r))}</ul>
      </section>
    </div>
  );
}
