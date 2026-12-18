import { AlertTriangle, Activity, Code2, ShieldCheck } from "lucide-react";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import dynamic from "next/dynamic";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { requirePanelAccessPage } from "@/lib/admin";
import { dbRead } from "@/lib/db";
import { products, workspaces } from "@/lib/db/schema";
import { asc, eq } from "drizzle-orm";
import { deriveLegacyKuroSecret } from "@/lib/kuro-legacy";
import {
  deriveApplicationCredentials,
  deriveApplicationResponsePublicKey,
} from "@/lib/application-security";
import { deriveSdkStringProtectionProfile, protectSdkString } from "@/lib/sdk-string-protection";
import { sdkEndpoints } from "@/lib/sdk-templates";
import { panelOrigin } from "@/lib/request-origin";

const SdkConsole = dynamic(
  () => import("@/components/admin/sdk-generator").then((module) => module.SdkConsole),
  {
    loading: () => (
      <div className="glass-card space-y-3 rounded-2xl p-5" aria-busy="true" aria-label="Loading SDK generator">
        <div className="h-4 w-40 animate-pulse rounded bg-white/10" />
        <div className="h-24 w-full animate-pulse rounded-xl bg-white/[0.04]" />
      </div>
    ),
  },
);

export const metadata = { title: "SDK & API" };

export default async function SdkPage() {
  const { role, workspaceId } = await requirePanelAccessPage();
  if (role === "reseller") redirect("/admin");

  const [workspace, productsForSdk, requestHeaders] = await Promise.all([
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
        sdkStringEncryption: true,
        secretVersion: true,
        active: true,
      },
      orderBy: [asc(products.name)],
    }),
    headers(),
  ]);
  if (!workspace) throw new Error("Workspace not found.");
  const baseUrl = panelOrigin(requestHeaders);
  if (!baseUrl) throw new Error("Could not determine the panel URL for the SDK endpoint.");
  const projectBase = `${baseUrl}/api/v1/projects/${workspace.publicId}`;
  const legacyConfigured = Boolean(process.env.APPLICATION_API_SECRET || process.env.KEY_ENCRYPTION_SECRET);
  const sdkProducts = productsForSdk.map((product) => {
    const credentials = legacyConfigured
      ? deriveApplicationCredentials(workspaceId, product.id, product.secretVersion)
      : { hmacKey: "", encryptionKey: "" };
    const legacySecret =
      legacyConfigured && product.allowLegacyConnect
        ? deriveLegacyKuroSecret(workspaceId, product.id, product.secretVersion)
        : "";
    const endpoints = sdkEndpoints(projectBase, product.slug);
    const sdkStringProtection = legacyConfigured
      ? deriveSdkStringProtectionProfile(workspaceId, product.id, product.secretVersion)
      : undefined;
    const protectedStrings =
      sdkStringProtection && product.sdkStringEncryption
        ? {
            validateEndpoint: protectSdkString(endpoints.validate, {
              profile: sdkStringProtection,
              productSlug: product.slug,
              purpose: "validate-url",
            }),
            heartbeatEndpoint: protectSdkString(endpoints.heartbeat, {
              profile: sdkStringProtection,
              productSlug: product.slug,
              purpose: "heartbeat-url",
            }),
            validatePath: protectSdkString(new URL(endpoints.validate).pathname, {
              profile: sdkStringProtection,
              productSlug: product.slug,
              purpose: "validate-path",
            }),
            heartbeatPath: protectSdkString(new URL(endpoints.heartbeat).pathname, {
              profile: sdkStringProtection,
              productSlug: product.slug,
              purpose: "heartbeat-path",
            }),
            ...(legacySecret
              ? {
                  connectEndpoint: protectSdkString(endpoints.connect, {
                    profile: sdkStringProtection,
                    productSlug: product.slug,
                    purpose: "connect-url",
                  }),
                }
              : {}),
          }
        : undefined;
    return {
      ...product,
      requireHmac: true,
      responsePublicKey: legacyConfigured
        ? deriveApplicationResponsePublicKey(workspaceId, product.id, product.secretVersion)
        : "",
      legacySecret,
      protectedStrings,
      sdkStringProtection,
      ...credentials,
    };
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="SDK & API"
        description="Choose an application, protocol, and code format to generate product-bound client code for C++, Java, or cURL."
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
              Protected application API (HMAC + AES-GCM + signed responses + heartbeat)
            </p>
            <p>
              API v1 requires HMAC-SHA256 request signatures on every validation/heartbeat request, with optional AES-256-GCM encrypted request and response bodies.
              Every validation/heartbeat response is signed with a per-application ECDSA P-256 key; the panel keeps the private key server-side and the generated C++ and Java SDKs verify the response with the embedded public key.
              Generated C++ and Java SDKs encrypt endpoint URLs and signing paths with AES-256-GCM by default using a unique per-application protection profile, and include validation, heartbeat, HMAC, signed-response verification, and AES-GCM helpers.
              The Java client uses only the JDK, enforces HTTPS, disables redirects, caps response size, and retries
              once on server clock skew. Embedded key material can still be extracted from a distributed binary; these controls
              deter tampering but are not a secret trust boundary. Keep protected actions server-authorized.
            </p>
          </div>
          <div className="border-t border-line-soft pt-4">
            <p className="mb-1 font-medium text-fg">Kuro-compatible MD5 `/connect`</p>
            <p>
              The generator provides this legacy form protocol for C++ and Java at an application-scoped{" "}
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
