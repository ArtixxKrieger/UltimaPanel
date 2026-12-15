import { ChangePasswordForm } from "@/components/admin/change-password-form";
import { TwoFactorSetup } from "@/components/admin/two-factor-setup";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { requirePanelAccessPage } from "@/lib/admin";
import { getPendingTwoFactorSetup } from "@/lib/two-factor-setup";

export const metadata = { title: "Profile" };

export default async function ProfilePage() {
  const { user, twoFactorEnabled } = await requirePanelAccessPage();
  const pendingTwoFactor = twoFactorEnabled
    ? null
    : await getPendingTwoFactorSetup(user.id, user.email);

  return (
    <div className="space-y-5">
      <PageHeader title="Profile" description="Manage your password and two-factor authentication." />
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

      <TwoFactorSetup enabled={twoFactorEnabled} pending={pendingTwoFactor} />
    </div>
  );
}
