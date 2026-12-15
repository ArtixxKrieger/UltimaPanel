import { and, asc, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { ChangePasswordForm } from "@/components/admin/change-password-form";
import { AutomationTokenCard } from "@/components/admin/automation-token-card";
import { ProfileForm } from "@/components/admin/profile-form";
import { TwoFactorSetup } from "@/components/admin/two-factor-setup";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { isTwoFactorEnabled, requirePanelAccessPage } from "@/lib/admin";
import { decryptAutomationToken } from "@/lib/automation-token";
import { dbRead } from "@/lib/db";
import { automationTokens, products } from "@/lib/db/schema";
import { panelOrigin } from "@/lib/request-origin";
import { getPendingTwoFactorSetup } from "@/lib/two-factor-setup";

export const metadata = { title: "Profile" };

export default async function ProfilePage() {
  const { user, workspaceId } = await requirePanelAccessPage();
  const requestHeaders = await headers();
  const apiOrigin = panelOrigin(requestHeaders) ?? "https://your-panel-domain.vercel.app";
  const [twoFactorEnabled, pendingTwoFactor, tokenRecord, productRows] = await Promise.all([
    isTwoFactorEnabled(user.id),
    getPendingTwoFactorSetup(user.id, user.email),
    dbRead.query.automationTokens.findFirst({
      where: eq(automationTokens.userId, user.id),
      columns: { tokenCipher: true },
    }),
    dbRead
      .select({ slug: products.slug })
      .from(products)
      .where(and(eq(products.workspaceId, workspaceId), eq(products.active, true)))
      .orderBy(asc(products.name))
      .limit(1),
  ]);
  let automationToken: string | null = null;
  if (tokenRecord) {
    try {
      automationToken = decryptAutomationToken(tokenRecord.tokenCipher);
    } catch {
      automationToken = null;
    }
  }
  const pendingSetup = twoFactorEnabled ? null : pendingTwoFactor;
  const apiEndpoint = `${apiOrigin}/api/v1/automation/keys`;
  const productSlug = productRows[0]?.slug ?? "your-application-slug";

  return (
    <div className="space-y-5">
      <PageHeader title="Profile" description="Update your profile, password, two-factor authentication, and automation token." />
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Account details</CardTitle>
            <CardDescription>Your sign-in identity is managed securely by the panel.</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <ProfileForm name={user.name ?? ""} email={user.email} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Change password</CardTitle>
            <CardDescription>Use your current password to set a new one.</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <ChangePasswordForm />
        </CardContent>
      </Card>

      <TwoFactorSetup enabled={twoFactorEnabled} pending={pendingSetup} />
      <AutomationTokenCard token={automationToken} apiEndpoint={apiEndpoint} productSlug={productSlug} />
    </div>
  );
}
