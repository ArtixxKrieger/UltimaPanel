import { unstable_cache } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { DEFAULT_ACCENT_COLOR, normalizeAccentColor } from "@/lib/accent";
import { dbRead } from "@/lib/db";
import { appSettings } from "@/lib/db/schema";

export function workspaceSettingsTag(workspaceId: string) {
  return `workspace-settings:${workspaceId}`;
}

export async function getWorkspaceAppearance(workspaceId: string) {
  const load = unstable_cache(
    async () => {
      const settings = await dbRead.query.appSettings.findMany({
        where: and(
          eq(appSettings.workspaceId, workspaceId),
          inArray(appSettings.key, ["panel_name", "accent_color"]),
        ),
        columns: { key: true, value: true },
      });
      const panelNameSetting = settings.find((setting) => setting.key === "panel_name");
      const accentSetting = settings.find((setting) => setting.key === "accent_color");
      return {
        panelName: typeof panelNameSetting?.value === "string" ? panelNameSetting.value : "Ultima",
        accentColor: normalizeAccentColor(accentSetting?.value ?? DEFAULT_ACCENT_COLOR),
      };
    },
    [`workspace-appearance:${workspaceId}`],
    { revalidate: 300, tags: [workspaceSettingsTag(workspaceId)] },
  );
  return load();
}
