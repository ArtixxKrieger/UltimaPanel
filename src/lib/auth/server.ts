import { cache } from "react";
import { createNeonAuth } from "@neon/auth/next/server";

export const auth = createNeonAuth({
  baseUrl: process.env.NEON_AUTH_BASE_URL!,
  cookies: { secret: process.env.NEON_AUTH_COOKIE_SECRET! },
});

export type SessionUser = {
  id: string;
  email: string;
  emailVerified: boolean;
  name?: string | null;
  image?: string | null;
};

export const getAuthSession = cache(async () => auth.getSession());

export type SessionContext = {
  user: SessionUser | null;
  sessionId: string | null;
  sessionCreatedAt: string | Date | null;
};

export const getSessionContext = cache(async (): Promise<SessionContext> => {
  const { data } = await getAuthSession();
  const user = data?.user;
  const sessionId = data?.session?.id ?? null;
  const sessionCreatedAt = data?.session?.createdAt ?? null;
  if (!user?.id || !user.email) return { user: null, sessionId, sessionCreatedAt };
  return {
    user: {
      id: user.id,
      email: user.email,
      emailVerified: Boolean(user.emailVerified),
      name: user.name ?? null,
      image: user.image ?? null,
    },
    sessionId,
    sessionCreatedAt,
  };
});

export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  return (await getSessionContext()).user;
});
