import { ChangePasswordForm } from "@/components/admin/change-password-form";
import { ProfileForm } from "@/components/admin/profile-form";
import { TwoFactorSetup } from "@/components/admin/two-factor-setup";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { isTwoFactorEnabled, requirePanelAccessPage } from "@/lib/admin";

import { getPendingTwoFactorSetup } from "@/lib/two-factor-setup";

export const metadata = { title: "Profile" };

export default async function ProfilePage() {
  const { user } = await requirePanelAccessPage();
  const [twoFactorEnabled, pendingTwoFactor] = await Promise.all([
    isTwoFactorEnabled(user.id),
    getPendingTwoFactorSetup(user.id, user.email),
  ]);
  const pendingSetup = twoFactorEnabled ? null : pendingTwoFactor;

  return (
    <div className="space-y-5">
      <PageHeader title="Profile" description="Update your profile, password, and two-factor authentication." />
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
    </div>
  );
}
