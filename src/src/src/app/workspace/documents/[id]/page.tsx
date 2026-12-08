import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getLocale } from "@/lib/locale";
import DocumentDetail from "@/components/document-detail";
import "../../../people.css";
import "../../../chat.css";
import "../../../spend.css";
import "../../../templates.css";
import "../../investigations/investigations.css";

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const lang = await getLocale();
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

  return <DocumentDetail organizationId={membership.organization_id} documentId={id} userId={user.id} role={membership.membership_role} lang={lang} />;
}
