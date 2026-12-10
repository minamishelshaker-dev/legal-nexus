import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getLocale } from "@/lib/locale";
import { canOpen } from "@/lib/access";
import Reports from "@/components/reports";
import "../../people.css";
import "../../chat.css";
import "../../searchpage.css";
import "../../templates.css";
import "../../spend.css";
import "../investigations/investigations.css";
import "../../reports.css";

export default async function ReportsPage() {
  const lang = await getLocale();
  const ar = lang === "ar";
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: membership } = await supabase
    .from("organization_memberships")
    .select("organization_id,membership_role")
    .eq("user_id", user.id)
    .eq("status", "active")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!membership) redirect("/onboarding");

  if (!canOpen("reports", membership.membership_role)) {
    return (
      <div className="denied">
        <strong>{ar ? "هذه الوحدة غير متاحة لدورك" : "This module is not available for your role"}</strong>
        {ar ? "التقارير والتحليلات متاحة للمالك ومدير النظام ومدير الشؤون القانونية والمحامين ومسؤول العقود." : "Reports & analytics are available to the owner, administrators, legal managers, lawyers and contract managers."}
      </div>
    );
  }

  return <Reports organizationId={membership.organization_id} userId={user.id} role={membership.membership_role} lang={lang} />;
}
