import { and, asc, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { AutomationTokenCard } from "@/components/admin/automation-token-card";
import { PageHeader } from "@/components/ui/page";
import { requirePanelAccessPage } from "@/lib/admin";
import { decryptAutomationToken } from "@/lib/automation-token";
import { dbRead } from "@/lib/db";
import { automationTokens, products } from "@/lib/db/schema";
import { panelOrigin } from "@/lib/request-origin";

export const metadata = { title: "Automation" };

export default async function AutomationPage() {
  const { user, role, workspaceId } = await requirePanelAccessPage();
  const requestHeaders = await headers();
  const apiOrigin = panelOrigin(requestHeaders) ?? "https://your-panel-domain.vercel.app";
  const [tokenRecord, productRows] = await Promise.all([
    dbRead.query.automationTokens.findFirst({
      where: eq(automationTokens.userId, user.id),
      columns: { tokenCipher: true },
    }),
    dbRead
      .select({ slug: products.slug, name: products.name })
      .from(products)
      .where(and(eq(products.workspaceId, workspaceId), eq(products.active, true)))
      .orderBy(asc(products.name))
      .limit(50),
  ]);

  let automationToken: string | null = null;
  if (tokenRecord) {
    try {
      automationToken = decryptAutomationToken(tokenRecord.tokenCipher);
    } catch {
      automationToken = null;
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Automation & Bots"
        description="Create a personal automation token and connect external Telegram or store bots to issue license keys."
      />
      <AutomationTokenCard
        token={automationToken}
        apiEndpoint={`${apiOrigin}/api/v1/automation/keys`}
        products={productRows}
        canManageApplications={role !== "reseller"}
      />
    </div>
  );
}
