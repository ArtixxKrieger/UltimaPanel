import { desc, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { ProductDeleteButton, ProductDialog, ProductStateToggle, type ProductRecord } from "@/components/admin/product-dialog";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requirePanelAccess } from "@/lib/admin";
import { db } from "@/lib/db";
import { licenses, products } from "@/lib/db/schema";
import { formatNumber } from "@/lib/utils";

export const metadata = { title: "Products" };

export default async function ProductsPage() {
  const { role, workspaceId } = await requirePanelAccess();
  if (role === "reseller") redirect("/admin");

  const rows = await db
    .select({
      id: products.id,
      name: products.name,
      slug: products.slug,
      description: products.description,
      defaultDurationDays: products.defaultDurationDays,
      keyPriceCredits: products.keyPriceCredits,
      hwidLock: products.hwidLock,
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
        title="Products"
        description="Manage product defaults, reseller pricing, and linked license counts."
        actions={<ProductDialog />}
      />

      {rows.length === 0 ? (
        <Card>
          <EmptyState
            title="No products yet"
            description="Create a product to attach keys to it. You can also generate keys without a product."
            action={<ProductDialog />}
          />
        </Card>
      ) : (
        <Card>
          <Table className="min-w-[760px]">
            <THead>
              <TR>
                <TH>Product</TH>
                <TH>Default term</TH>
                <TH>Device lock</TH>
                <TH>Reseller price</TH>
                <TH>Licenses</TH>
                <TH>Status</TH>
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
                  defaultDurationDays: product.defaultDurationDays,
                  keyPriceCredits: product.keyPriceCredits,
                  hwidLock: product.hwidLock,
                  active: product.active,
                };
                return (
                  <TR key={product.id}>
                    <TD>
                      <p className="font-medium text-fg">{product.name}</p>
                      <code className="mono text-[10px] text-muted">{product.slug}</code>
                    </TD>
                    <TD className="text-muted">
                      {product.defaultDurationDays === 0 ? "Lifetime" : `${product.defaultDurationDays} days`}
                    </TD>
                    <TD className="text-muted">{product.hwidLock ? "Locked" : "Open"}</TD>
                    <TD className="mono text-muted">{formatNumber(product.keyPriceCredits)} credits</TD>
                    <TD className="text-muted">
                      {formatNumber(product.activeLicenses)} active / {formatNumber(product.licenseCount)} total
                    </TD>
                    <TD>
                      <ProductStateToggle id={product.id} name={product.name} active={product.active} />
                    </TD>
                    <TD>
                      <div className="flex items-center justify-end gap-1">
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
