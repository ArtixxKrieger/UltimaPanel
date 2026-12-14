import { AlertTriangle, Activity, Code2, ShieldCheck } from "lucide-react";
import { redirect } from "next/navigation";
import { ApiTester, SdkGenerator } from "@/components/admin/sdk-generator";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { requirePanelAccess } from "@/lib/admin";
import { db } from "@/lib/db";
import { workspaces } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

export const metadata = { title: "SDK & API" };

export default async function SdkPage() {
  const { role, workspaceId } = await requirePanelAccess();
  if (role === "reseller") redirect("/admin");

  const workspace = await db.query.workspaces.findFirst({
    where: eq(workspaces.id, workspaceId),
    columns: { publicId: true },
  });
  if (!workspace) throw new Error("Workspace not found.");

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") ?? "";
  const endpoint = baseUrl
    ? `${baseUrl}/api/v1/projects/${workspace.publicId}/validate`
    : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="SDK & API"
        description="Generate a client example for your workspace’s live license-validation API."
      />

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Your live validation endpoint</CardTitle>
            <CardDescription>Send a POST request with a license key and stable device identifier.</CardDescription>
          </div>
          <Badge tone={endpoint ? "success" : "neutral"} dot>{endpoint ? "Live route" : "URL not configured"}</Badge>
        </CardHeader>
        <CardContent>
          {endpoint ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <code className="mono min-w-0 break-all rounded-lg border border-line bg-ink-2 px-3 py-2.5 text-xs text-fg">
                POST {endpoint}
              </code>
              <span className="shrink-0 rounded-md border border-line-soft bg-panel-2 px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                Workspace-specific
              </span>
            </div>
          ) : (
            <p className="text-xs leading-relaxed text-muted">
              Set <code className="mono text-fg">NEXT_PUBLIC_APP_URL</code> to your deployed panel URL to generate
              copy-ready examples.
            </p>
          )}
        </CardContent>
      </Card>

      {endpoint ? (
        <>
          <SdkGenerator endpoint={endpoint} />
          <ApiTester endpoint={endpoint} />
        </>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Activity className="size-4 text-accent" />
              <CardTitle>Heartbeat, in plain language</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-2 text-xs leading-relaxed text-muted">
            <p>
              A heartbeat is a periodic check made after login. A client sends its session token to the server;
              the server can then notice an expired or revoked license and end that session without waiting for
              the app to restart.
            </p>
            <p className="text-fg">
              This panel does not currently create sessions or provide a heartbeat route. Its live API validates
              each request independently.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-accent" />
              <CardTitle>What the live API protects</CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-xs leading-relaxed text-muted">
              <li>HTTPS transport, workspace-scoped key lookup, and per-IP/per-key rate limits.</li>
              <li>Optional HWID binding and server-side expiry, revoke, disable, and product checks.</li>
              <li>
                The project ID identifies the workspace; it is public routing information, not an API secret.
              </li>
              <li>
                Keep protected features server-authorized where possible. A client-side check can be patched by
                someone who controls the device.
              </li>
            </ul>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-warning" />
            <CardTitle>Protocols in the supplied examples</CardTitle>
          </div>
          <Badge tone="warning" dot>Not live in this panel</Badge>
        </CardHeader>
        <CardContent className="space-y-4 text-xs leading-relaxed text-muted">
          <div>
            <p className="mb-1 flex items-center gap-2 font-medium text-fg">
              <Code2 className="size-3.5 text-muted" />
              Protected session API (HMAC + RSA + heartbeat)
            </p>
            <p>
              The example calls <code className="mono text-fg">/api/v1/auth</code> and{" "}
              <code className="mono text-fg">/api/v1/heartbeat</code>; neither route exists here yet. Its compiled-in
              HMAC and AES keys can be extracted from a distributed app, so they must not be treated as secrets.
              An RSA public key is safe to ship, but this panel currently has no matching response-signing flow.
            </p>
          </div>
          <div className="border-t border-line-soft pt-4">
            <p className="mb-1 font-medium text-fg">Kuro-compatible MD5 `/connect`</p>
            <p>
              The legacy sample expects a <code className="mono text-fg">/connect</code> endpoint that is also not
              implemented. MD5 plus a shared secret embedded in an app is not suitable for new integrations;
              use the live endpoint above instead of assuming this older protocol is supported.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
