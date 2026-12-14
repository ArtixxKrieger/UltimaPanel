import { redirect } from "next/navigation";
import { ProfileForm } from "@/components/admin/profile-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { getSessionUser } from "@/lib/auth/server";

export const metadata = { title: "Profile" };

export default async function ProfilePage() {
  const user = await getSessionUser();
  if (!user) redirect("/auth/sign-in");

  return (
    <div className="space-y-5">
      <PageHeader title="Profile" description="Update the name shown to other panel staff." />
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
    </div>
  );
}
