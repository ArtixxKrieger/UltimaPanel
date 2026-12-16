import { asc, desc, eq } from "drizzle-orm";
import { Crown, HeartHandshake, Send } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { ContributorManager } from "@/components/admin/contributor-manager";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { requirePanelAccessPage } from "@/lib/admin";
import { canManageContributors, normalizeTelegramHandle } from "@/lib/contributors";
import { dbRead } from "@/lib/db";
import { contributors } from "@/lib/db/schema";
import { cn } from "@/lib/utils";

export const metadata = { title: "Contributors" };

export default async function ContributorsPage() {
  const { role, workspaceId, user } = await requirePanelAccessPage();
  const rows = await dbRead
    .select()
    .from(contributors)
    .where(eq(contributors.workspaceId, workspaceId))
    .orderBy(desc(contributors.featured), asc(contributors.createdAt));
  const canManage = canManageContributors(role, user.email);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Contributors"
        description="People who helped make Ultima Panel better."
        actions={canManage ? <ContributorManager /> : undefined}
      />

      {rows.length === 0 ? (
        <EmptyState title="No contributors yet" description="Contributors will appear here once they are added." />
      ) : (
        <div className="grid gap-4">
          {rows.map((contributor) => {
            const handle = normalizeTelegramHandle(contributor.telegramHandle) ?? contributor.telegramHandle;
            const contributorRole = contributor.role || "Contributor";

            return (
              <Card
                key={contributor.id}
                className={cn(
                  "relative overflow-hidden",
                  contributor.featured && "contributor-owner-card",
                )}
              >
                <CardContent className="relative flex flex-col gap-4 py-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3.5">
                    <div
                      className={cn(
                        "relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-xl border",
                        contributor.featured
                          ? "border-[#f5c451]/45 bg-[#f5c451]/10 text-[#f8dc83]"
                          : "border-accent/25 bg-accent/10 text-accent",
                      )}
                    >
                      {contributor.avatarUrl ? (
                        <Image
                          src={contributor.avatarUrl}
                          alt={contributor.name}
                          width={48}
                          height={48}
                          unoptimized
                          className="size-full object-cover"
                        />
                      ) : contributor.featured ? (
                        <Crown className="size-5" />
                      ) : (
                        <HeartHandshake className="size-5" />
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-semibold tracking-tight text-fg sm:text-base">
                          {contributor.name}
                        </h2>
                        {contributor.featured ? (
                          <span className="contributor-owner-badge inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em]">
                            <Crown className="size-3" />
                            {contributorRole}
                          </span>
                        ) : (
                          <Badge tone="neutral">{contributorRole}</Badge>
                        )}
                      </div>
                      {contributor.bio ? (
                        <p className="mt-1 text-xs text-muted">{contributor.bio}</p>
                      ) : null}
                    </div>
                  </div>

                  <Link
                    href={`https://t.me/${handle}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      "inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-[color,background-color,border-color,transform] duration-150 hover:-translate-y-px active:translate-y-0 active:scale-[0.99] motion-reduce:transform-none motion-reduce:transition-none",
                      contributor.featured
                        ? "border-[#f5c451]/35 bg-[#f5c451]/10 text-[#f8dc83] hover:border-[#f5c451]/60 hover:bg-[#f5c451]/15"
                        : "border-line bg-panel-2 text-muted hover:border-accent/35 hover:text-accent",
                    )}
                  >
                    <Send className="size-3.5" />
                    <span className="mono">@{handle}</span>
                  </Link>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
