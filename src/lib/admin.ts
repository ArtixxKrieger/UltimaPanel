import { cache } from "react";
import { and, eq, isNull, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getSessionContext, type SessionUser } from "@/lib/auth/server";
import { db, dbRead } from "@/lib/db";
import { admins, panelSessions, panelTwoFactor, resellers, workspaces, DEFAULT_WORKSPACE_ID } from "@/lib/db/schema";

export type PanelRole = "owner" | "admin" | "reseller";
export type AuthErrorCode = "unauthenticated" | "email_verification_required" | "two_factor_required" | "session_replaced" | "forbidden";
export type PanelMembership = {
  role: PanelRole;
  workspaceId: string;
  memberId: string | null;
  creditBalance: number | null;
  displayName: string | null;
};
export type PanelContext = PanelMembership & { user: SessionUser; twoFactorEnabled: boolean };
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
    return {
      role: "owner",
      workspaceId: DEFAULT_WORKSPACE_ID,
      memberId: null,
      creditBalance: null,
      displayName: user.name?.trim() || user.email,
    };
  }

  const email = user.email.toLowerCase();
  const adminColumns = {
    id: true,
    name: true,
    role: true,
    email: true,
    userId: true,
    workspaceId: true,
    active: true,
    creditBalance: true,
  } as const;
  const resellerColumns = {
    id: true,
    name: true,
    email: true,
    active: true,
    userId: true,
    workspaceId: true,
    creditBalance: true,
  } as const;
  const [adminByUser, resellerByUser] = await Promise.all([
    dbRead.query.admins.findFirst({ where: eq(admins.userId, user.id), columns: adminColumns }),
    dbRead.query.resellers.findFirst({ where: eq(resellers.userId, user.id), columns: resellerColumns }),
  ]);

  if (adminByUser) {
    return adminByUser.active
      ? {
          role: adminByUser.role,
          workspaceId: adminByUser.workspaceId,
          memberId: adminByUser.id,
          creditBalance: adminByUser.creditBalance,
          displayName: adminByUser.name ?? user.name?.trim() ?? adminByUser.email,
        }
      : null;
  }
  if (resellerByUser) {
    return resellerByUser.active
      ? {
          role: "reseller",
          workspaceId: resellerByUser.workspaceId,
          memberId: resellerByUser.id,
          creditBalance: resellerByUser.creditBalance,
          displayName: resellerByUser.name,
        }
      : null;
  }

  const [adminByEmail, resellerByEmail] = await Promise.all([
    dbRead.query.admins.findFirst({ where: eq(admins.email, email), columns: adminColumns }),
    dbRead.query.resellers.findFirst({ where: eq(resellers.email, email), columns: resellerColumns }),
  ]);

  if (adminByEmail) {
    if (!adminByEmail.active) return null;
    if (!adminByEmail.userId) {
      const linkedName = adminByEmail.name ?? user.name?.trim() ?? null;
      await db
        .update(admins)
        .set({ userId: user.id, name: linkedName })
        .where(and(eq(admins.email, adminByEmail.email), isNull(admins.userId)));
      return {
        role: adminByEmail.role,
        workspaceId: adminByEmail.workspaceId,
        memberId: adminByEmail.id,
        creditBalance: adminByEmail.creditBalance,
        displayName: linkedName ?? adminByEmail.email,
      };
    }
    return null;
  }

  if (resellerByEmail) {
    if (!resellerByEmail.active) return null;
    if (!resellerByEmail.userId) {
      await db
        .update(resellers)
        .set({ userId: user.id })
        .where(and(eq(resellers.id, resellerByEmail.id), isNull(resellers.userId)));
      return {
        role: "reseller",
        workspaceId: resellerByEmail.workspaceId,
        memberId: resellerByEmail.id,
        creditBalance: resellerByEmail.creditBalance,
        displayName: resellerByEmail.name,
      };
    }
    return null;
  }

  return null;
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
        name: user.name?.trim() || null,
        email: user.email.toLowerCase(),
        role: "owner",
      })
      .onConflictDoNothing()
      .returning({ id: admins.id, workspaceId: admins.workspaceId });
    if (claimed) {
      return {
        role: "owner",
        workspaceId: claimed.workspaceId,
        memberId: claimed.id,
        creditBalance: 0,
        displayName: user.name?.trim() || user.email,
      };
    }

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
        name: user.name?.trim() || null,
        email: user.email.toLowerCase(),
        role: "owner",
      })
      .returning({ id: admins.id, workspaceId: admins.workspaceId });
    if (!owner) throw new Error("Could not create workspace owner.");
    return {
      role: "owner",
      workspaceId: owner.workspaceId,
      memberId: owner.id,
      creditBalance: 0,
      displayName: user.name?.trim() || user.email,
    };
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

async function readPanelSessionState(userId: string) {
  const result = await dbRead.execute<{
    session_id: string | null;
    updated_at: Date | string | null;
    two_factor_verified_at: Date | string | null;
    two_factor_enabled: boolean | string | null;
  }>(sql`
    SELECT
      ps.session_id,
      ps.updated_at,
      ps.two_factor_verified_at,
      EXISTS (
        SELECT 1
        FROM ${panelTwoFactor} ptf
        WHERE ptf.user_id = ${userId}
          AND ptf.enabled_at IS NOT NULL
      ) AS two_factor_enabled
    FROM (SELECT 1) AS singleton
    LEFT JOIN ${panelSessions} ps ON ps.user_id = ${userId}
  `);
  const row = result.rows[0];
  return {
    session: row?.session_id
      ? {
          sessionId: row.session_id,
          updatedAt: new Date(row.updated_at ?? 0),
          twoFactorVerifiedAt: row.two_factor_verified_at ? new Date(row.two_factor_verified_at) : null,
        }
      : undefined,
    twoFactorEnabled: row?.two_factor_enabled === true || row?.two_factor_enabled === "t",
  };
}

type PanelAccessState =
  | { kind: "unauthenticated" }
  | { kind: "email_verification_required" }
  | { kind: "no_membership"; user: SessionUser }
  | { kind: "ok"; context: PanelContext };

type PanelAccessRow = {
  admin: {
    id: string;
    role: "owner" | "admin";
    workspaceId: string;
    active: boolean;
    creditBalance: number;
    email: string;
    name: string | null;
  } | null;
  reseller: {
    id: string;
    name: string;
    workspaceId: string;
    active: boolean;
    creditBalance: number;
  } | null;
  session_id: string | null;
  updated_at: Date | string | null;
  two_factor_verified_at: Date | string | null;
  two_factor_enabled: boolean | string | null;
};

async function readPanelAccessData(user: SessionUser) {
  if (isAdminEmail(user.email)) {
    const state = await readPanelSessionState(user.id);
    return {
      membership: {
        role: "owner" as const,
        workspaceId: DEFAULT_WORKSPACE_ID,
        memberId: null,
        creditBalance: null,
        displayName: user.name?.trim() || user.email,
      },
      ...state,
    };
  }

  const result = await dbRead.execute<PanelAccessRow>(sql`
    SELECT
      (
        SELECT json_build_object(
          'id', a.id,
          'role', a.role,
          'workspaceId', a.workspace_id,
          'active', a.active,
          'creditBalance', a.credit_balance,
          'email', a.email,
          'name', a.name
        )
        FROM ${admins} a
        WHERE a.user_id = ${user.id}
        LIMIT 1
      ) AS admin,
      (
        SELECT json_build_object(
          'id', r.id,
          'name', r.name,
          'workspaceId', r.workspace_id,
          'active', r.active,
          'creditBalance', r.credit_balance
        )
        FROM ${resellers} r
        WHERE r.user_id = ${user.id}
        LIMIT 1
      ) AS reseller,
      ps.session_id,
      ps.updated_at,
      ps.two_factor_verified_at,
      EXISTS (
        SELECT 1
        FROM ${panelTwoFactor} ptf
        WHERE ptf.user_id = ${user.id}
          AND ptf.enabled_at IS NOT NULL
      ) AS two_factor_enabled
    FROM (SELECT 1) AS singleton
    LEFT JOIN ${panelSessions} ps ON ps.user_id = ${user.id}
  `);
  const row = result.rows[0];
  const session = row?.session_id
    ? {
        sessionId: row.session_id,
        updatedAt: new Date(row.updated_at ?? 0),
        twoFactorVerifiedAt: row.two_factor_verified_at ? new Date(row.two_factor_verified_at) : null,
      }
    : undefined;
  const twoFactorEnabled = row?.two_factor_enabled === true || row?.two_factor_enabled === "t";

  if (row?.admin) {
    if (row.admin.active && !row.admin.name && user.name?.trim()) {
      const nextName = user.name.trim();
      await db
        .update(admins)
        .set({ name: nextName })
        .where(and(eq(admins.id, row.admin.id), isNull(admins.name)));
      row.admin.name = nextName;
    }
    return {
      membership: row.admin.active
        ? {
            role: row.admin.role,
            workspaceId: row.admin.workspaceId,
            memberId: row.admin.id,
            creditBalance: row.admin.creditBalance,
            displayName: row.admin.name ?? user.name?.trim() ?? row.admin.email,
          }
        : null,
      session,
      twoFactorEnabled,
    };
  }
  if (row?.reseller) {
    return {
      membership: row.reseller.active
        ? {
            role: "reseller" as const,
            workspaceId: row.reseller.workspaceId,
            memberId: row.reseller.id,
            creditBalance: row.reseller.creditBalance,
            displayName: row.reseller.name,
          }
        : null,
      session,
      twoFactorEnabled,
    };
  }

  // First sign-in after an email invitation: link the invited email to this auth user.
  return {
    membership: await getPanelMembership(user),
    session,
    twoFactorEnabled,
  };
}

async function loadPanelAccessState(): Promise<PanelAccessState> {
  const { user, sessionId, sessionCreatedAt } = await getSessionContext();
  if (!user) return { kind: "unauthenticated" };
  if (!user.emailVerified) return { kind: "email_verification_required" };
  if (!sessionId) throw new AuthError("Your login session could not be verified. Sign in again.", 401);

  const { membership, session: initialStateSession, twoFactorEnabled } =
    await readPanelAccessData(user);
  if (!membership) return { kind: "no_membership", user };

  const readSession = () =>
    dbRead.query.panelSessions.findFirst({
      where: eq(panelSessions.userId, user.id),
      columns: { sessionId: true, updatedAt: true, twoFactorVerifiedAt: true },
    });

  let current = initialStateSession;
  if (!current) {
    await db
      .insert(panelSessions)
      .values({ userId: user.id, sessionId, updatedAt: new Date() })
      .onConflictDoNothing({ target: panelSessions.userId });
    current = await readSession();
    if (!current) throw new Error("Could not persist the panel session.");
  }

  if (current.sessionId !== sessionId) {
    const createdAt = sessionCreatedAt instanceof Date
      ? sessionCreatedAt
      : new Date(sessionCreatedAt ?? 0);
    const canRecover = Number.isFinite(createdAt.getTime()) &&
      createdAt.getTime() > current.updatedAt.getTime();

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

  if (twoFactorEnabled && !current.twoFactorVerifiedAt) {
    throw new AuthError("Two-factor authentication code required.", 401, "two_factor_required");
  }

  return { kind: "ok", context: { user, ...membership, twoFactorEnabled } };
}

export const getPanelAccessState = cache(loadPanelAccessState);

async function loadPanelAccess(): Promise<PanelContext> {
  const state = await getPanelAccessState();
  if (state.kind === "unauthenticated") throw new AuthError("Sign in required", 401);
  if (state.kind === "email_verification_required") {
    throw new AuthError("Verify your email address to continue.", 401, "email_verification_required");
  }
  if (state.kind === "no_membership") {
    throw new AuthError("Panel access required. Create a workspace or ask for an invitation.", 403);
  }
  return state.context;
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
