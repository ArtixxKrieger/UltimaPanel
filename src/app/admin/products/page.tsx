import { desc, sql } from "drizzle-orm";
import { Boxes, Cpu, Timer } from "lucide-react";
import { ProductDialog, ProductStateToggle, type ProductRecord } from "@/components/admin/product-dialog";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { db } from "@/lib/db";
import { licenses, products } from "@/lib/db/schema";
import { requireAdminPage } from "@/lib/admin";
import { formatNumber } from "@/lib/utils";

export const metadata = { title: "Products" };

export default async function ProductsPage() {
  const { workspaceId } = await requireAdminPage();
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
        description="Group keys by product. HWID policy and default duration are inherited at generation time."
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
        <div className="grid gap-3 md:grid-cols-2">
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
              <Card key={product.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="grid size-9 place-items-center rounded-lg border border-line bg-ink-2 text-accent">
                      <Boxes className="size-4" />
                    </span>
                    <div>
                      <p className="text-sm font-medium text-fg">{product.name}</p>
                      <p className="mono text-[11px] text-muted">{product.slug}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Badge tone={product.active ? "success" : "neutral"} dot>
                      {product.active ? "Active" : "Disabled"}
                    </Badge>
                    <ProductDialog product={record} />
                  </div>
                </div>

                {product.description ? (
                  <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-muted">{product.description}</p>
                ) : null}

                <div className="mt-4 grid grid-cols-2 gap-2 border-t border-line-soft pt-3 sm:grid-cols-4">
                  <Metric icon={<Timer className="size-3" />} label="Default" value={product.defaultDurationDays === 0 ? "Lifetime" : `${product.defaultDurationDays}d`} />
                  <Metric icon={<Cpu className="size-3" />} label="HWID" value={product.hwidLock ? "Locked" : "Open"} />
                  <Metric label="Price" value={`${product.keyPriceCredits} credits`} />
                  <Metric label="Keys" value={`${formatNumber(product.activeLicenses)}/${formatNumber(product.licenseCount)}`} />
                </div>

                <div className="mt-3 flex justify-end">
                  <ProductStateToggle id={product.id} active={product.active} />
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Metric({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <div>
      <p className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-muted">
        {icon}
        {label}
      </p>
      <p className="mt-0.5 text-xs text-fg">{value}</p>
    </div>
  );
}
