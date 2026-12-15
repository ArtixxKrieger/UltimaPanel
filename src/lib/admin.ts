import { cache } from "react";
import { and, eq, isNull } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getAuthSession, getSessionUser, type SessionUser } from "@/lib/auth/server";
import { db, dbRead } from "@/lib/db";
import { admins, panelSessions, panelTwoFactor, resellers, workspaces, DEFAULT_WORKSPACE_ID } from "@/lib/db/schema";

export type PanelRole = "owner" | "admin" | "reseller";
export type AuthErrorCode = "unauthenticated" | "email_verification_required" | "two_factor_required" | "session_replaced" | "forbidden";
export type PanelMembership = { role: PanelRole; workspaceId: string };
export type PanelContext = PanelMembership & { user: SessionUser };
export type WorkspaceSessionUser = SessionUser & { workspaceId: string; role: PanelRole };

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

async function loadPanelMembership(user: SessionUser | null): Promise<PanelMembership | null> {
  if (!user || !user.emailVerified) return null;

  if (isAdminEmail(user.email)) {
    return { role: "owner", workspaceId: DEFAULT_WORKSPACE_ID };
  }

  let admin = await dbRead.query.admins.findFirst({
    where: eq(admins.userId, user.id),
    columns: { role: true, email: true, userId: true, workspaceId: true, active: true },
  });
  if (!admin) {
    admin = await dbRead.query.admins.findFirst({
      where: eq(admins.email, user.email.toLowerCase()),
      columns: { role: true, email: true, userId: true, workspaceId: true, active: true },
    });
    if (admin && !admin.active) return null;
    if (admin && !admin.userId) {
      await db
        .update(admins)
        .set({ userId: user.id })
        .where(and(eq(admins.email, admin.email), isNull(admins.userId)));
    } else if (admin?.userId && admin.userId !== user.id) {
      admin = undefined;
    }
  }
  if (admin) return admin.active ? { role: admin.role, workspaceId: admin.workspaceId } : null;

  let reseller = await dbRead.query.resellers.findFirst({
    where: eq(resellers.userId, user.id),
    columns: { id: true, email: true, active: true, userId: true, workspaceId: true },
  });
  if (!reseller) {
    reseller = await dbRead.query.resellers.findFirst({
      where: eq(resellers.email, user.email.toLowerCase()),
      columns: { id: true, email: true, active: true, userId: true, workspaceId: true },
    });
    if (reseller && !reseller.active) return null;
    if (reseller && !reseller.userId) {
      await db
        .update(resellers)
        .set({ userId: user.id })
        .where(and(eq(resellers.id, reseller.id), isNull(resellers.userId)));
    } else if (reseller?.userId && reseller.userId !== user.id) {
      reseller = undefined;
    }
  }
  return reseller?.active ? { role: "reseller", workspaceId: reseller.workspaceId } : null;
}

export const getPanelMembership = cache(loadPanelMembership);

export async function createOwnerWorkspace(user: SessionUser): Promise<PanelMembership> {
  if (!user.emailVerified) {
    throw new AuthError("Verify your email address before creating a workspace.", 401, "email_verification_required");
  }
  const existing = await loadPanelMembership(user);
  if (existing) return existing;

  const reservedAdmin = await dbRead.query.admins.findFirst({
    where: eq(admins.email, user.email.toLowerCase()),
    columns: { id: true },
  });
  const reservedReseller = await dbRead.query.resellers.findFirst({
    where: eq(resellers.email, user.email.toLowerCase()),
    columns: { id: true },
  });
  if (reservedAdmin || reservedReseller) {
    throw new AuthError("This email is already assigned to another panel account.", 403);
  }

  const defaultWorkspace = await dbRead.query.workspaces.findFirst({
    where: eq(workspaces.id, DEFAULT_WORKSPACE_ID),
    columns: { id: true },
  });
  if (!defaultWorkspace) throw new Error("Workspace migration has not been applied.");

  const existingOwner = await dbRead.query.admins.findFirst({
    where: and(eq(admins.workspaceId, DEFAULT_WORKSPACE_ID), eq(admins.role, "owner")),
    columns: { id: true },
  });
  if (!existingOwner && envAdmins().length === 0) {
    const [claimed] = await db
      .insert(admins)
      .values({
        userId: user.id,
        workspaceId: DEFAULT_WORKSPACE_ID,
        email: user.email.toLowerCase(),
        role: "owner",
      })
      .onConflictDoNothing()
      .returning({ workspaceId: admins.workspaceId });
    if (claimed) return { role: "owner", workspaceId: claimed.workspaceId };

    const racedMembership = await loadPanelMembership(user);
    if (racedMembership) return racedMembership;
  }

  const [workspace] = await db
    .insert(workspaces)
    .values({ name: `${user.name?.trim() || "Owner"} Workspace` })
    .returning({ id: workspaces.id });
  if (!workspace) throw new Error("Could not create workspace.");

  try {
    const [owner] = await db
      .insert(admins)
      .values({
        userId: user.id,
        workspaceId: workspace.id,
        email: user.email.toLowerCase(),
        role: "owner",
      })
      .returning({ workspaceId: admins.workspaceId });
    if (!owner) throw new Error("Could not create workspace owner.");
    return { role: "owner", workspaceId: owner.workspaceId };
  } catch (error) {
    await db.delete(workspaces).where(eq(workspaces.id, workspace.id));
    const racedMembership = await loadPanelMembership(user);
    if (racedMembership) return racedMembership;
    throw error;
  }
}

export async function getPanelRole(user: SessionUser | null): Promise<PanelRole | null> {
  return (await getPanelMembership(user))?.role ?? null;
}

export async function isAdmin(user: SessionUser | null): Promise<boolean> {
  const role = await getPanelRole(user);
  return role === "owner" || role === "admin";
}

async function loadIsTwoFactorEnabled(userId: string): Promise<boolean> {
  const record = await dbRead.query.panelTwoFactor.findFirst({
    where: eq(panelTwoFactor.userId, userId),
    columns: { enabledAt: true },
  });
  return Boolean(record?.enabledAt);
}

export const isTwoFactorEnabled = cache(loadIsTwoFactorEnabled);

export async function requireTwoFactorEnabled(userId: string): Promise<void> {
  if (!(await isTwoFactorEnabled(userId))) {
    throw new AuthError(
      "Enable two-factor authentication in Profile before performing this action.",
      403,
      "forbidden",
    );
  }
}

async function loadPanelAccess(): Promise<PanelContext> {
  const user = await getSessionUser();
  if (!user) throw new AuthError("Sign in required", 401);
  if (!user.emailVerified) {
    throw new AuthError("Verify your email address to continue.", 401, "email_verification_required");
  }

  const membership = await getPanelMembership(user);
  if (!membership) throw new AuthError("Panel access required. Create a workspace or ask for an invitation.", 403);

  const { data } = await getAuthSession();
  const session = data?.session;
  if (!session?.id) throw new AuthError("Your login session could not be verified. Sign in again.", 401);
  const sessionId = session.id;

  const readSession = () =>
    dbRead.query.panelSessions.findFirst({
      where: eq(panelSessions.userId, user.id),
      columns: { sessionId: true, updatedAt: true, twoFactorVerifiedAt: true },
    });

  let current = await readSession();
  if (!current) {
    await db
      .insert(panelSessions)
      .values({ userId: user.id, sessionId, updatedAt: new Date() })
      .onConflictDoNothing({ target: panelSessions.userId });
    current = await readSession();
    if (!current) throw new Error("Could not persist the panel session.");
  }

  if (current.sessionId !== sessionId) {
    const sessionCreatedAt = session.createdAt instanceof Date
      ? session.createdAt
      : new Date(session.createdAt);
    const canRecover = Number.isFinite(sessionCreatedAt.getTime()) &&
      sessionCreatedAt.getTime() > current.updatedAt.getTime();

    if (!canRecover) {
      throw new AuthError("You were signed out because this account is active on another device.", 401, "session_replaced");
    }

    const [updated] = await db
      .update(panelSessions)
      .set({ sessionId, twoFactorVerifiedAt: null, updatedAt: new Date() })
      .where(and(eq(panelSessions.userId, user.id), eq(panelSessions.sessionId, current.sessionId)))
      .returning({ sessionId: panelSessions.sessionId });
    if (updated?.sessionId !== sessionId) {
      const latest = await readSession();
      if (latest?.sessionId !== sessionId) {
        throw new AuthError("You were signed out because this account is active on another device.", 401, "session_replaced");
      }
    }
    current = (await readSession()) ?? current;
  }

  if ((await isTwoFactorEnabled(user.id)) && !current.twoFactorVerifiedAt) {
    throw new AuthError("Two-factor authentication code required.", 401, "two_factor_required");
  }

  return { user, ...membership };
}

export const requirePanelAccess = cache(loadPanelAccess);

export class AuthError extends Error {
  constructor(
    message: string,
    public status: 401 | 403,
    public code: AuthErrorCode = status === 401 ? "unauthenticated" : "forbidden",
  ) {
    super(message);
  }
}

export async function requireAdmin(): Promise<WorkspaceSessionUser> {
  const { user, role, workspaceId } = await requirePanelAccess();
  if (role === "reseller") throw new AuthError("Admin access required", 403);
  return { ...user, role, workspaceId };
}

export async function requireOwner(): Promise<WorkspaceSessionUser> {
  const { user, role, workspaceId } = await requirePanelAccess();
  if (role !== "owner") throw new AuthError("Owner access required", 403);
  return { ...user, role, workspaceId };
}

export async function requirePanelAccessPage(): Promise<PanelContext> {
  try {
    return await requirePanelAccess();
  } catch (error) {
    if (error instanceof AuthError) {
      redirect(
        error.code === "two_factor_required"
          ? "/auth/two-factor"
          : error.code === "email_verification_required"
            ? "/auth/verify-email"
            : "/auth/sign-in",
      );
    }
    throw error;
  }
}

export async function requireAdminPage(): Promise<WorkspaceSessionUser> {
  const { user, role, workspaceId } = await requirePanelAccessPage();
  if (role === "reseller") redirect("/admin");
  return { ...user, role, workspaceId };
}

export async function requireOwnerPage(): Promise<WorkspaceSessionUser> {
  const { user, role, workspaceId } = await requirePanelAccessPage();
  if (role !== "owner") redirect("/admin");
  return { ...user, role, workspaceId };
}
