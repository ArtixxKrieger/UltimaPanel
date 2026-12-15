import { and, eq } from "drizzle-orm";
import { db, dbRead } from "@/lib/db";
import { appSettings, DEFAULT_WORKSPACE_ID, webhookDeliveries } from "@/lib/db/schema";

export const WEBHOOK_SETTING_KEY = "discord_webhook_url";

export type DiscordEmbed = {
  workspaceId: string;
  event: string;
  title: string;
  description?: string;
  color?: number;
  fields?: { name: string; value: string; inline?: boolean }[];
};

export async function getWebhookUrl(workspaceId: string): Promise<string | null> {
  try {
    const row = await dbRead.query.appSettings.findFirst({
      where: and(eq(appSettings.workspaceId, workspaceId), eq(appSettings.key, WEBHOOK_SETTING_KEY)),
    });
    if (typeof row?.value === "string" && row.value.trim()) {
      return row.value.trim();
    }
  } catch (error) {
    console.error("[discord] failed to read webhook setting", error);
  }
  return workspaceId === DEFAULT_WORKSPACE_ID ? process.env.DISCORD_WEBHOOK_URL?.trim() || null : null;
}

/** Fire a Discord webhook notification. Never throws; records delivery outcome. */
export async function notifyDiscord(embed: DiscordEmbed): Promise<void> {
  const url = await getWebhookUrl(embed.workspaceId);
  if (!url) return;

  let ok = false;
  let statusCode: number | null = null;
  let message: string | null = null;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: "Ultima Panel",
        embeds: [
          {
            title: embed.title,
            description: embed.description,
            color: embed.color ?? 0xc6f24e,
            fields: embed.fields?.slice(0, 10),
            footer: { text: embed.event },
            timestamp: new Date().toISOString(),
          },
        ],
      }),
      signal: AbortSignal.timeout(4000),
    });
    statusCode = response.status;
    ok = response.ok;
    if (!ok) message = (await response.text()).slice(0, 300);
  } catch (error) {
    message = error instanceof Error ? error.message : "unknown error";
  }

  try {
    await db.insert(webhookDeliveries).values({
      workspaceId: embed.workspaceId,
      event: embed.event,
      ok,
      statusCode,
      error: message,
    });
  } catch (error) {
    console.error("[discord] failed to record delivery", error);
  }
}
