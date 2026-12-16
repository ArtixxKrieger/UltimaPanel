import { redirect } from "next/navigation";
import { AdminAnalytics } from "@/components/admin/analytics/admin-analytics";
import { OwnerAnalytics } from "@/components/admin/analytics/owner-analytics";
import { ResellerAnalytics } from "@/components/admin/analytics/reseller-analytics";
import { requirePanelAccessPage } from "@/lib/admin";

export const metadata = { title: "Analytics" };

export default async function AnalyticsPage() {
  const { user, role, workspaceId, memberId, creditBalance, displayName } =
    await requirePanelAccessPage();
  if (role === "reseller") {
    if (!memberId) redirect("/admin");
    return (
      <ResellerAnalytics
        resellerId={memberId}
        name={displayName ?? user.name ?? user.email}
        workspaceId={workspaceId}
        creditBalance={creditBalance ?? 0}
      />
    );
  }
  if (role === "admin") {
    if (!memberId) redirect("/admin");
    return (
      <AdminAnalytics
        adminId={memberId}
        name={displayName ?? user.name ?? user.email}
        workspaceId={workspaceId}
        creditBalance={creditBalance ?? 0}
      />
    );
  }
  return <OwnerAnalytics workspaceId={workspaceId} />;
}
