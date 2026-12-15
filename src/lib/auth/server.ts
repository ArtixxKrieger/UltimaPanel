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

/** Request-scoped cache so layout, page, and server actions share one auth lookup. */
export const getAuthSession = cache(async () => auth.getSession());

export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const { data } = await getAuthSession();
  const user = data?.user;
  if (!user?.id || !user.email) return null;
  return {
    id: user.id,
    email: user.email,
    emailVerified: Boolean(user.emailVerified),
    name: user.name ?? null,
    image: user.image ?? null,
  };
});
