import { and, desc, eq } from "drizzle-orm";
import { CheckCircle2, ShieldCheck, XCircle } from "lucide-react";
import { WebhookForm } from "@/components/admin/webhook-form";
import { PanelNameForm } from "@/components/admin/panel-name-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { db } from "@/lib/db";
import { appSettings, webhookDeliveries, workspaces } from "@/lib/db/schema";
import { requireOwnerPage } from "@/lib/admin";
import { WEBHOOK_SETTING_KEY } from "@/lib/discord";
import { formatDate } from "@/lib/utils";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { workspaceId } = await requireOwnerPage();
  const [setting, nameSetting, deliveries, workspace] = await Promise.all([
    db.query.appSettings.findFirst({ where: and(eq(appSettings.workspaceId, workspaceId), eq(appSettings.key, WEBHOOK_SETTING_KEY)) }),
    db.query.appSettings.findFirst({ where: and(eq(appSettings.workspaceId, workspaceId), eq(appSettings.key, "panel_name")) }),
    db.select().from(webhookDeliveries)
      .where(eq(webhookDeliveries.workspaceId, workspaceId))
      .orderBy(desc(webhookDeliveries.createdAt))
      .limit(8),
    db.query.workspaces.findFirst({ where: eq(workspaces.id, workspaceId) }),
  ]);
  if (!workspace) throw new Error("Workspace not found.");

  const currentUrl = typeof setting?.value === "string" ? setting.value : "";
  const panelName = typeof nameSetting?.value === "string" ? nameSetting.value : "Ultima Panel";
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "https://your-app.vercel.app").replace(/\/$/, "");
  const validationEndpoint = `${appUrl}/api/v1/projects/${workspace.publicId}/validate`;

  return (
    <div className="space-y-5">
      <PageHeader title="Settings" description="Integrations, deployment notes, and the security model." />

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Panel name</CardTitle>
            <CardDescription>Set the name displayed to your team.</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <PanelNameForm panelName={panelName} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Discord notifications</CardTitle>
            <CardDescription>Post key and device events into a channel.</CardDescription>
          </div>
          <Badge tone={currentUrl ? "success" : "neutral"} dot>
            {currentUrl ? "Connected" : "Not configured"}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-5">
          <WebhookForm currentUrl={currentUrl} />

          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted">Recent deliveries</p>
            {deliveries.length === 0 ? (
              <p className="text-xs text-muted">No deliveries yet.</p>
            ) : (
              <div className="divide-y divide-line-soft rounded-lg border border-line bg-ink-2">
                {deliveries.map((delivery) => (
                  <div key={delivery.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[11px]">
                    <div className="flex min-w-0 items-center gap-2">
                      {delivery.ok ? (
                        <CheckCircle2 className="size-3.5 shrink-0 text-accent" />
                      ) : (
                        <XCircle className="size-3.5 shrink-0 text-danger" />
                      )}
                      <code className="mono truncate text-fg/80">{delivery.event}</code>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-muted">
                      <span className="mono">{delivery.statusCode ?? "—"}</span>
                      <span>{formatDate(delivery.createdAt)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Your validation endpoint</CardTitle>
              <CardDescription>Use this project-specific URL in the apps connected to this workspace.</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <code className="mono block break-all rounded-lg border border-line bg-ink-2 p-3 text-[11px] text-fg">
              {validationEndpoint}
            </code>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Security model</CardTitle>
              <CardDescription>What the panel guarantees.</CardDescription>
            </div>
            <ShieldCheck className="size-4 text-accent" />
          </CardHeader>
          <CardContent>
            <ul className="space-y-2.5 text-xs leading-relaxed text-muted">
              <li>
                <span className="text-fg">Keys at rest:</span> SHA-256 for lookups, AES-256-GCM ciphertext for
                reveal. No plaintext column.
              </li>
              <li>
                <span className="text-fg">HWID binding:</span> first validation locks the device; mismatches are
                rejected and logged.
              </li>
              <li>
                <span className="text-fg">Expiry:</span> optional start-on-activation so resold keys do not burn
                shelf life.
              </li>
              <li>
                <span className="text-fg">Rate limits:</span> 60 req/min per IP, 20/min per key, 30/min per reseller.
              </li>
              <li>
                <span className="text-fg">Audit trail:</span> admin actions, key reveals, activations, reseller
                debits.
              </li>
            </ul>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>API reference</CardTitle>
            <CardDescription>Client apps use this workspace-specific license-validation endpoint.</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <pre className="mono overflow-x-auto rounded-lg border border-line bg-ink-2 p-3 text-[11px] leading-relaxed text-fg/80">
{`# Validate (public, rate limited)
curl -X POST ${validationEndpoint} \\
  -H 'content-type: application/json' \\
  -d '{"key":"ULTA-...","hwid":"abc123"}'`}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}
