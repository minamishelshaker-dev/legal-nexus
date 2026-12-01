import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getLocale } from "@/lib/locale";
import { canOpen } from "@/lib/access";
import EntityWorkspace from "@/components/entity-workspace";
import "../../../people.css";
import "../../../chat.css";
import "../../../spend.css";
import "../../../templates.css";
import "../../../governance.css";

export default async function EntityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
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

  if (!canOpen("governance", membership.membership_role)) {
    return (
      <div className="denied">
        <strong>{ar ? "هذه الوحدة غير متاحة لدورك" : "This module is not available for your role"}</strong>
        {ar ? "سجلات الحوكمة متاحة لأدوار القانون والإدارة فقط." : "Governance records are available to legal and administrative roles only."}
      </div>
    );
  }

  const isManager = ["owner", "admin", "legal_manager"].includes(membership.membership_role);
  return <EntityWorkspace organizationId={membership.organization_id} entityId={id} userId={user.id} isManager={isManager} lang={lang} />;
}
