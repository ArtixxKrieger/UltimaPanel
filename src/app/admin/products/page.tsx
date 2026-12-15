import { desc, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import {
  ApplicationPricingDialog,
  ProductDeleteButton,
  ProductDialog,
  ProductStateToggle,
  type ProductRecord,
} from "@/components/admin/product-dialog";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requirePanelAccessPage } from "@/lib/admin";
import { dbRead } from "@/lib/db";
import { licenses, products } from "@/lib/db/schema";
import { formatNumber } from "@/lib/utils";
import { priceUnitLabel } from "@/lib/pricing";

export const metadata = { title: "Applications" };

export default async function ProductsPage() {
  const { role, workspaceId } = await requirePanelAccessPage();
  if (role === "reseller") redirect("/admin");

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
      requireHmac: products.requireHmac,
      requireEncryption: products.requireEncryption,
      allowLegacyConnect: products.allowLegacyConnect,
      remoteConfig: products.remoteConfig,
      defaultDurationDays: products.defaultDurationDays,
      priceCredits: products.priceCredits,
      priceUnit: products.priceUnit,
      active: products.active,
      licenseCount: sql<number>`count(${licenses.id})::int`,
      activeLicenses: sql<number>`(count(${licenses.id}) filter (where ${licenses.status} = 'active'))::int`,
    })
    .from(products)
    .leftJoin(
      licenses,
      sql`${licenses.productId} = ${products.id} and ${licenses.workspaceId} = ${workspaceId}`,
    )
    .where(sql`${products.workspaceId} = ${workspaceId}`)
    .groupBy(products.id)
    .orderBy(desc(products.createdAt));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Applications"
        description="Configure app endpoints, service status, versions, security, and key pricing."
        actions={<ProductDialog />}
      />

      {rows.length === 0 ? (
        <Card>
          <EmptyState
            title="No applications yet"
            description="Create an application to scope keys and connect its app to a dedicated API endpoint."
            action={<ProductDialog />}
          />
        </Card>
      ) : (
        <Card>
          <Table className="min-w-[1120px]">
            <THead>
              <TR>
                <TH>Application / API ID</TH>
                <TH>Service</TH>
                <TH>Version</TH>
                <TH>Heartbeat</TH>
                <TH>Pricing</TH>
                <TH>Keys</TH>
                <TH>Availability</TH>
                <TH className="text-right">Actions</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((product) => {
                const record: ProductRecord = {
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
                  requireHmac: product.requireHmac,
                  requireEncryption: product.requireEncryption,
                  allowLegacyConnect: product.allowLegacyConnect,
                  remoteConfig: product.remoteConfig,
                  defaultDurationDays: product.defaultDurationDays,
                  priceCredits: product.priceCredits,
                  priceUnit: product.priceUnit,
                  active: product.active,
                };
                return (
                  <TR key={product.id}>
                    <TD>
                      <p className="font-medium text-fg">{product.name}</p>
                      <code className="mono text-[10px] text-muted">{product.slug}</code>
                      {product.description ? (
                        <p className="mt-1 max-w-xs truncate text-[10px] text-muted">{product.description}</p>
                      ) : null}
                    </TD>
                    <TD>
                      <Badge
                        tone={product.serviceStatus === "online" ? "success" : product.serviceStatus === "maintenance" ? "warning" : "danger"}
                        dot
                      >
                        {product.serviceStatus}
                      </Badge>
                    </TD>
                    <TD>
                      <p className="mono text-xs text-fg">{product.currentVersion}</p>
                      <p className="text-[10px] text-muted">minimum {product.minimumVersion}</p>
                    </TD>
                    <TD className="mono text-xs text-muted">{product.heartbeatIntervalSeconds}s</TD>
                    <TD className="mono text-xs text-muted">
                      {formatNumber(product.priceCredits)} credits/{priceUnitLabel(product.priceUnit, 1)}
                    </TD>
                    <TD className="text-muted">
                      {formatNumber(product.activeLicenses)} active / {formatNumber(product.licenseCount)} total
                    </TD>
                    <TD>
                      <ProductStateToggle id={product.id} name={product.name} active={product.active} />
                    </TD>
                    <TD>
                      <div className="flex items-center justify-end gap-1">
                        <ApplicationPricingDialog
                          id={product.id}
                          name={product.name}
                          priceCredits={product.priceCredits}
                          priceUnit={product.priceUnit}
                        />
                        <ProductDialog product={record} />
                        {role === "owner" ? <ProductDeleteButton id={product.id} name={product.name} /> : null}
                      </div>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
