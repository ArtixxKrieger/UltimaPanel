import { redirect } from "next/navigation";
import { VerifyEmailForm } from "@/components/verify-email-form";
import { getSessionUser } from "@/lib/auth/server";

export const metadata = { title: "Verify email" };

export default async function VerifyEmailPage() {
  const user = await getSessionUser();
  if (!user) redirect("/auth/sign-in");
  if (user.emailVerified) redirect("/admin");
  return <VerifyEmailForm email={user.email} />;
}
