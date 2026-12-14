import { auth } from "@/lib/auth/server";

export default auth.middleware({
  loginUrl: "/auth/sign-in",
  publicRoutes: ["/", "/auth", "/api/v1", "/api/health", "/api/cron/prune-audit-logs"],
});

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|dragon-logo\\.png).*)"],
};
