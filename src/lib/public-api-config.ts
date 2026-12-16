import { and, eq } from "drizzle-orm";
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
      const product = await dbRead.query.products.findFirst({
        where: and(eq(products.workspaceId, workspaceId), eq(products.slug, slug)),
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
          remoteConfig: true,
          apiQuotaPerMinute: true,
        },
      });
      return product ?? null;
    },
    [`public-product-config:${workspaceId}:${slug}`],
    { revalidate: 30, tags: [publicProductConfigTag(workspaceId)] },
  );
  return load();
}
