import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { TwoFactorChallenge } from "@/components/two-factor-challenge";
import { getPanelMembership, isTwoFactorEnabled } from "@/lib/admin";
import { getAuthSession, getSessionUser } from "@/lib/auth/server";
import { dbRead } from "@/lib/db";
import { panelSessions } from "@/lib/db/schema";

export const metadata = { title: "Two-factor authentication" };

export default async function TwoFactorPage() {
  const user = await getSessionUser();
  if (!user) redirect("/auth/sign-in");
  if (!user.emailVerified) redirect("/auth/verify-email");

  const membership = await getPanelMembership(user);
  if (!membership) redirect("/admin");

  if (!(await isTwoFactorEnabled(user.id))) redirect("/admin");

  const { data } = await getAuthSession();
  const sessionId = data?.session?.id;
  if (!sessionId) redirect("/auth/sign-in");

  const current = await dbRead.query.panelSessions.findFirst({
    where: eq(panelSessions.userId, user.id),
    columns: { sessionId: true, twoFactorVerifiedAt: true },
  });
  if (!current || current.sessionId !== sessionId) redirect("/auth/sign-in");
  if (current.twoFactorVerifiedAt) redirect("/admin");

  return <TwoFactorChallenge email={user.email} />;
}
