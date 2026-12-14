import { eq, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { auth, getSessionUser, type SessionUser } from "@/lib/auth/server";
import { db } from "@/lib/db";
import { admins, panelSessions, resellers } from "@/lib/db/schema";

export type PanelRole = "owner" | "admin" | "reseller";

function envAdmins(): string[] {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return envAdmins().includes(email.toLowerCase());
}

export async function adminExists(): Promise<boolean> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(admins);
  return (row?.count ?? 0) > 0;
}

export async function isAdmin(user: SessionUser | null): Promise<boolean> {
  if (!user) return false;
  const role = await getPanelRole(user);
  return role === "owner" || role === "admin";
}

export async function getPanelRole(user: SessionUser | null): Promise<PanelRole | null> {
  if (!user) return null;
  if (isAdminEmail(user.email)) return "owner";

  let admin = await db.query.admins.findFirst({
    where: eq(admins.userId, user.id),
    columns: { role: true, email: true, userId: true },
  });
  if (!admin) {
    admin = await db.query.admins.findFirst({
      where: eq(admins.email, user.email.toLowerCase()),
      columns: { role: true, email: true, userId: true },
    });
    if (admin && !admin.userId) {
      await db.update(admins).set({ userId: user.id }).where(eq(admins.email, admin.email));
    } else if (admin?.userId && admin.userId !== user.id) {
      admin = undefined;
    }
  }
  if (admin) return admin.role;

  let reseller = await db.query.resellers.findFirst({
    where: eq(resellers.userId, user.id),
    columns: { id: true, email: true, active: true, userId: true },
  });
  if (!reseller) {
    reseller = await db.query.resellers.findFirst({
      where: eq(resellers.email, user.email.toLowerCase()),
      columns: { id: true, email: true, active: true, userId: true },
    });
    if (reseller && !reseller.userId) {
      await db.update(resellers).set({ userId: user.id }).where(eq(resellers.id, reseller.id));
    } else if (reseller?.userId && reseller.userId !== user.id) {
      reseller = undefined;
    }
  }
  return reseller?.active ? "reseller" : null;
}

export async function requirePanelAccess(): Promise<{ user: SessionUser; role: PanelRole }> {
  const user = await getSessionUser();
  if (!user) throw new AuthError("Sign in required", 401);

  const role = await getPanelRole(user);
  if (!role) throw new AuthError("Panel access required. Ask the owner for an invitation.", 403);

  const { data } = await auth.getSession();
  const sessionId = data?.session?.id;
  if (!sessionId) throw new AuthError("Your login session could not be verified. Sign in again.", 401);

  const current = await db.query.panelSessions.findFirst({
    where: eq(panelSessions.userId, user.id),
    columns: { sessionId: true },
  });
  if (!current) {
    await db.insert(panelSessions).values({ userId: user.id, sessionId });
  } else if (current.sessionId !== sessionId) {
    throw new AuthError("You were signed out because this account is active on another device.", 401);
  }

  return { user, role };
}

export class AuthError extends Error {
  constructor(
    message: string,
    public status: 401 | 403,
  ) {
    super(message);
  }
}

export async function requireAdmin(): Promise<SessionUser> {
  const { user, role } = await requirePanelAccess();
  if (role === "reseller") throw new AuthError("Admin access required", 403);
  return user;
}

export async function requireOwner(): Promise<SessionUser> {
  const { user, role } = await requirePanelAccess();
  if (role !== "owner") throw new AuthError("Owner access required", 403);
  return user;
}

export async function requireAdminPage(): Promise<SessionUser> {
  const { user, role } = await requirePanelAccess();
  if (role === "reseller") redirect("/admin");
  return user;
}

export async function requireOwnerPage(): Promise<SessionUser> {
  const { user, role } = await requirePanelAccess();
  if (role !== "owner") redirect("/admin");
  return user;
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new AuthError("Sign in required", 401);
  return user;
}
