import { desc, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import {
  ProductDeleteButton,
  ProductDialog,
  ProductRotateSecretsButton,
  ProductStateToggle,
  type ProductRecord,
} from "@/components/admin/product-dialog";
import { ProductSecretList, type ProductSecretPreviews } from "@/components/admin/product-secrets";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { requirePanelAccessPage } from "@/lib/admin";
import { dbRead } from "@/lib/db";
import { licenses, products } from "@/lib/db/schema";
import { formatNumber } from "@/lib/utils";
import { deriveApplicationCredentials } from "@/lib/application-security";
import { deriveLegacyKuroSecret } from "@/lib/kuro-legacy";

export const metadata = { title: "Applications" };

export default async function ProductsPage() {
  const { role, workspaceId } = await requirePanelAccessPage();
  if (role === "reseller") redirect("/admin");
  const now = new Date();

  const rows = await dbRead
    .select({
      id: products.id,
      name: products.name,
      slug: products.slug,
      description: products.description,
      serviceStatus: products.serviceStatus,
      currentVersion: products.currentVersion,
      minimumVersion: products.minimumVersion,
      heartbeatIntervalSeconds: products.heartbeatIntervalSeconds,
      forceUpdateUrl: products.forceUpdateUrl,
      maintenanceMessage: products.maintenanceMessage,
      requireEncryption: products.requireEncryption,
      requireHmac: products.requireHmac,
      apiQuotaPerMinute: products.apiQuotaPerMinute,
      allowLegacyConnect: products.allowLegacyConnect,
      sdkStringEncryption: products.sdkStringEncryption,
      secretVersion: products.secretVersion,
      remoteConfig: products.remoteConfig,
      licenseOptions: products.licenseOptions,
      active: products.active,
      licenseCount: sql<number>`count(${licenses.id})::int`,
      activeLicenses: sql<number>`(count(${licenses.id}) filter (where ${licenses.status} = 'active' and (${licenses.expiresAt} is null or ${licenses.expiresAt} > ${now})))::int`,
    })
    .from(products)
    .leftJoin(
      licenses,
      sql`${licenses.productId} = ${products.id} and ${licenses.workspaceId} = ${workspaceId}`,
    )
    .where(sql`${products.workspaceId} = ${workspaceId}`)
    .groupBy(products.id)
    .orderBy(desc(products.createdAt));

  const secretsConfigured = Boolean(process.env.APPLICATION_API_SECRET || process.env.KEY_ENCRYPTION_SECRET);
  const truncatePreview = (value: string) => (value.length > 18 ? `${value.slice(0, 18)}…` : value);
  const credentialPreviews = new Map<string, ProductSecretPreviews>();
  if (secretsConfigured) {
    for (const row of rows) {
      try {
        const credentials = deriveApplicationCredentials(workspaceId, row.id, row.secretVersion);
        const legacySecret = row.allowLegacyConnect
          ? deriveLegacyKuroSecret(workspaceId, row.id, row.secretVersion)
          : "";
        credentialPreviews.set(row.id, {
          hmacKey: truncatePreview(credentials.hmacKey),
          encryptionKey: truncatePreview(credentials.encryptionKey),
          legacySecret: legacySecret ? truncatePreview(legacySecret) : "",
        });
      } catch {
        credentialPreviews.set(row.id, { hmacKey: "", encryptionKey: "", legacySecret: "" });
      }
    }
  }

  const toRecord = (product: (typeof rows)[number]): ProductRecord => ({
    id: product.id,
    name: product.name,
    slug: product.slug,
    description: product.description,
    serviceStatus: product.serviceStatus,
    currentVersion: product.currentVersion,
    minimumVersion: product.minimumVersion,
    heartbeatIntervalSeconds: product.heartbeatIntervalSeconds,
    forceUpdateUrl: product.forceUpdateUrl,
    maintenanceMessage: product.maintenanceMessage,
    requireEncryption: product.requireEncryption,
    apiQuotaPerMinute: product.apiQuotaPerMinute,
    allowLegacyConnect: product.allowLegacyConnect,
    sdkStringEncryption: product.sdkStringEncryption,
    remoteConfig: product.remoteConfig,
    licenseOptions: product.licenseOptions,
    active: product.active,
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Applications"
        description="Configure app endpoints, service status, versions, security, and license options."
        actions={<ProductDialog allowFreeOptions={role === "owner"} />}
      />

      {rows.length === 0 ? (
        <Card>
          <EmptyState
            title="No applications yet"
            description="Create an application to scope keys and connect its app to a dedicated API endpoint."
            action={<ProductDialog allowFreeOptions={role === "owner"} />}
          />
        </Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {rows.map((product) => {
            const record = toRecord(product);
            const previews = credentialPreviews.get(product.id) ?? {
              hmacKey: "",
              encryptionKey: "",
              legacySecret: "",
            };
            const serviceTone =
              product.serviceStatus === "online"
                ? "success"
                : product.serviceStatus === "maintenance"
                  ? "warning"
                  : "danger";
            return (
              <Card key={product.id} className="flex min-w-0 flex-col">
                <div className="flex min-w-0 flex-1 flex-col gap-3 p-4 sm:p-5">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-semibold tracking-tight text-fg">{product.name}</p>
                        <Badge tone="info" className="max-w-full truncate uppercase">
                          {product.slug}
                        </Badge>
                      </div>
                      {product.description ? (
                        <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted">
                          {product.description}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      {!product.active ? <Badge tone="danger">APP DISABLED</Badge> : null}
                      <Badge tone={serviceTone} dot className="capitalize">
                        {product.serviceStatus}
                      </Badge>
                    </div>
                  </div>

                  <p className="text-[11px] leading-relaxed text-muted">
                    Version <span className="mono text-fg">{product.currentVersion}</span> (min{" "}
                    <span className="mono text-fg">{product.minimumVersion}</span>) · Keys:{" "}
                    <span className="mono text-fg">{formatNumber(product.activeLicenses)}</span> · Heartbeat:{" "}
                    <span className="mono text-fg">{product.heartbeatIntervalSeconds}s</span>
                  </p>

                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone={product.requireHmac ? "success" : "neutral"}>
                      HMAC SIGNATURE: {product.requireHmac ? "ON" : "OFF"}
                    </Badge>
                    <Badge tone={product.requireEncryption ? "warning" : "neutral"}>
                      AES ENCRYPTION: {product.requireEncryption ? "REQUIRED" : "OFF"}
                    </Badge>
                    <Badge tone={product.sdkStringEncryption ? "success" : "neutral"}>
                      SDK STRINGS: {product.sdkStringEncryption ? "ENCRYPTED" : "PLAIN"}
                    </Badge>
                    <Badge tone={product.allowLegacyConnect ? "warning" : "neutral"}>
                      LEGACY /CONNECT: {product.allowLegacyConnect ? "ON" : "OFF"}
                    </Badge>
                  </div>

                  <ProductSecretList
                    productId={product.id}
                    previews={previews}
                    showLegacy={product.allowLegacyConnect}
                  />

                  <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line-soft pt-3">
                    <ProductDialog product={record} allowFreeOptions={role === "owner"} trigger="button" />
                    <ProductStateToggle id={product.id} name={product.name} active={product.active} />
                    {role === "owner" ? (
                      <ProductRotateSecretsButton id={product.id} name={product.name} />
                    ) : null}
                    {role === "owner" ? (
                      <ProductDeleteButton id={product.id} name={product.name} withLabel />
                    ) : null}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
