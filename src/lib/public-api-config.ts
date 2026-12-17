import { eq } from "drizzle-orm";
import { unstable_cache } from "next/cache";
import { dbRead } from "@/lib/db";
import { products, type Product } from "@/lib/db/schema";

export type ApplicationProductConfig = Pick<
  Product,
  | "id"
  | "workspaceId"
  | "slug"
  | "active"
  | "serviceStatus"
  | "currentVersion"
  | "minimumVersion"
  | "heartbeatIntervalSeconds"
  | "forceUpdateUrl"
  | "maintenanceMessage"
  | "requireHmac"
  | "requireEncryption"
  | "allowLegacyConnect"
  | "secretVersion"
  | "remoteConfig"
  | "apiQuotaPerMinute"
>;

export function publicProductConfigTag(workspaceId: string) {
  return `public-product-config:${workspaceId}`;
}

export async function getPublicProductConfig(
  workspaceId: string,
  slug: string,
): Promise<ApplicationProductConfig | null> {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 64) return null;

  const load = unstable_cache(
    async () => {
      const rows = await dbRead.query.products.findMany({
        where: eq(products.workspaceId, workspaceId),
        columns: {
          id: true,
          workspaceId: true,
          slug: true,
          active: true,
          serviceStatus: true,
          currentVersion: true,
          minimumVersion: true,
          heartbeatIntervalSeconds: true,
          forceUpdateUrl: true,
          maintenanceMessage: true,
          requireHmac: true,
          requireEncryption: true,
          allowLegacyConnect: true,
          secretVersion: true,
          remoteConfig: true,
          apiQuotaPerMinute: true,
        },
      });
      return rows;
    },
    [`public-product-config:${workspaceId}`],
    { revalidate: 30, tags: [publicProductConfigTag(workspaceId)] },
  );
  const rows = await load();
  return rows.find((product) => product.slug === slug) ?? null;
}
