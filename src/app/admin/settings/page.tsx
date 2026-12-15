import { and, eq } from "drizzle-orm";
import { ShieldCheck } from "lucide-react";
import { AccentColorForm } from "@/components/admin/accent-color-form";
import { PanelNameForm } from "@/components/admin/panel-name-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { DEFAULT_ACCENT_COLOR, normalizeAccentColor } from "@/lib/accent";
import { dbRead } from "@/lib/db";
import { appSettings, workspaces } from "@/lib/db/schema";
import { requireOwnerPage } from "@/lib/admin";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { workspaceId } = await requireOwnerPage();
  const [nameSetting, accentSetting, workspace] = await Promise.all([
    dbRead.query.appSettings.findFirst({ where: and(eq(appSettings.workspaceId, workspaceId), eq(appSettings.key, "panel_name")) }),
    dbRead.query.appSettings.findFirst({ where: and(eq(appSettings.workspaceId, workspaceId), eq(appSettings.key, "accent_color")) }),
    dbRead.query.workspaces.findFirst({ where: eq(workspaces.id, workspaceId) }),
  ]);
  if (!workspace) throw new Error("Workspace not found.");

  const panelName = typeof nameSetting?.value === "string" ? nameSetting.value : "Ultima Panel";
  const accentColor = normalizeAccentColor(accentSetting?.value ?? DEFAULT_ACCENT_COLOR);
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "https://your-app.vercel.app").replace(/\/$/, "");
  const validationEndpoint = `${appUrl}/api/v1/projects/${workspace.publicId}/validate`;

  return (
    <div className="space-y-5">
      <PageHeader title="Settings" description="Panel name, accent color, validation endpoint, and the security model." />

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
            <CardTitle>Accent color</CardTitle>
            <CardDescription>Customize the accent used across the owner, admin, and reseller panel.</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <AccentColorForm accentColor={accentColor} />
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
                <span className="text-fg">Device limits:</span> each key accepts up to its configured number of
                unique HWIDs; extra devices are rejected and logged.
              </li>
              <li>
                <span className="text-fg">Expiry:</span> optional start-on-activation so resold keys do not burn
                shelf life.
              </li>
              <li>
                <span className="text-fg">Rate limits:</span> per-IP and per-key throttling across public endpoints, with optional Redis-backed distributed limits and WAF rules recommended for production.
              </li>
              <li>
                <span className="text-fg">Audit trail:</span> admin actions, key reveals, activations, reseller
                debits; records are retained for 30 days.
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
          <pre className="mono max-w-full overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-ink-2 p-3 text-[11px] leading-relaxed text-fg/80">
{`# Validate (public, rate limited)
curl -X POST ${validationEndpoint} \\
  -H 'content-type: application/json' \\
  -d '{"key":"YOUR-GENERATED-LICENSE-KEY","hwid":"abc123"}'`}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}
