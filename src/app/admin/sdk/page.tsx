import { AlertTriangle, Activity, Code2, ShieldCheck } from "lucide-react";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { SdkConsole } from "@/components/admin/sdk-generator";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { requirePanelAccessPage } from "@/lib/admin";
import { dbRead } from "@/lib/db";
import { products, workspaces } from "@/lib/db/schema";
import { asc, eq } from "drizzle-orm";
import { deriveLegacyKuroSecret } from "@/lib/kuro-legacy";
import { deriveApplicationCredentials } from "@/lib/application-security";

export const metadata = { title: "SDK & API" };

function configuredOrigin(value: string | undefined) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function requestOrigin(requestHeaders: Headers) {
  const host = (
    requestHeaders.get("x-forwarded-host")?.split(",")[0] ??
    requestHeaders.get("host") ??
    ""
  ).trim();
  if (!host || /[\s/@?#]/.test(host)) return null;

  try {
    const parsedHost = new URL(`http://${host}`);
    const isLocal =
      parsedHost.hostname === "localhost" ||
      parsedHost.hostname === "127.0.0.1" ||
      parsedHost.hostname === "[::1]";
    const forwardedProtocol = requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const protocol =
      forwardedProtocol === "http:" || forwardedProtocol === "https:"
        ? forwardedProtocol
        : forwardedProtocol === "http" || forwardedProtocol === "https"
          ? `${forwardedProtocol}:`
          : isLocal
            ? "http:"
            : "https:";
    return `${protocol}//${parsedHost.host}`;
  } catch {
    return null;
  }
}

export default async function SdkPage() {
  const { role, workspaceId } = await requirePanelAccessPage();
  if (role === "reseller") redirect("/admin");

  const [workspace, productsForSdk] = await Promise.all([
    dbRead.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId),
      columns: { publicId: true },
    }),
    dbRead.query.products.findMany({
      where: eq(products.workspaceId, workspaceId),
      columns: {
        id: true,
        name: true,
        slug: true,
        currentVersion: true,
        heartbeatIntervalSeconds: true,
        requireHmac: true,
        requireEncryption: true,
        allowLegacyConnect: true,
        active: true,
      },
      orderBy: [asc(products.name)],
    }),
  ]);
  if (!workspace) throw new Error("Workspace not found.");

  const requestHeaders = await headers();
  const baseUrl =
    requestOrigin(requestHeaders) ??
    configuredOrigin(process.env.NEXT_PUBLIC_APP_URL);
  if (!baseUrl) throw new Error("Could not determine the panel URL for the SDK endpoint.");
  const projectBase = `${baseUrl}/api/v1/projects/${workspace.publicId}`;
  const legacyConfigured = Boolean(process.env.APPLICATION_API_SECRET || process.env.KEY_ENCRYPTION_SECRET);
  const sdkProducts = productsForSdk.map((product) => {
    const credentials =
      legacyConfigured && (product.requireHmac || product.requireEncryption)
        ? deriveApplicationCredentials(workspaceId, product.id)
        : { hmacKey: "", encryptionKey: "" };
    return {
      ...product,
      legacySecret:
        legacyConfigured && product.allowLegacyConnect
          ? deriveLegacyKuroSecret(workspaceId, product.id)
          : "",
      ...credentials,
    };
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="SDK & API"
        description="Choose an application and protocol to generate product-bound client code."
      />

      <SdkConsole projectBase={projectBase} products={sdkProducts} />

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
              A heartbeat is a periodic license re-check after the app starts. The client sends the same license key,
              device ID, and app version to the application&apos;s heartbeat endpoint at the interval configured in
              Application settings.
            </p>
            <p className="text-fg">
              Heartbeats do not create server sessions or remotely close a process. Your app must stop protected
              features when a heartbeat reports an invalid, expired, disabled, or outdated license.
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
              <li>Per-key device limits and server-side expiry, revoke, and disable checks; application endpoints enforce the selected app.</li>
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
            <CardTitle>Protocol security notes</CardTitle>
          </div>
          <Badge tone="warning" dot>Legacy mode is compatibility only</Badge>
        </CardHeader>
        <CardContent className="space-y-4 text-xs leading-relaxed text-muted">
          <div>
            <p className="mb-1 flex items-center gap-2 font-medium text-fg">
              <Code2 className="size-3.5 text-muted" />
              Protected application API (HMAC + AES-GCM + heartbeat)
            </p>
            <p>
              API v1 can require HMAC-SHA256 request signatures and AES-256-GCM encrypted request and response bodies.
              The generated C++ SDK includes validation and heartbeat helpers. Its embedded key material can still
              be extracted from a distributed binary; these controls deter tampering but are not a secret trust
              boundary. Keep protected actions server-authorized.
            </p>
          </div>
          <div className="border-t border-line-soft pt-4">
            <p className="mb-1 font-medium text-fg">Kuro-compatible MD5 `/connect`</p>
            <p>
              The generator provides this legacy form protocol at an application-scoped{" "}
              <code className="mono text-fg">/api/v1/projects/&lt;id&gt;/applications/&lt;slug&gt;/connect</code> route. Its MD5 token and
              client-embedded compatibility secret are extractable; use the live JSON API for new integrations.
              The compatibility secret is derived from <code className="mono text-fg">APPLICATION_API_SECRET</code> (or the legacy <code className="mono text-fg">KEY_ENCRYPTION_SECRET</code>),
              so rotating that server secret breaks existing generated Kuro clients.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
