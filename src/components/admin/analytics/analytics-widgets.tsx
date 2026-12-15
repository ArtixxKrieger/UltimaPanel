import { BarChart3, Boxes } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { ApplicationPerformance, DayBucket, TransactionRow } from "@/lib/analytics";
import { formatNumber, timeAgo } from "@/lib/utils";

export function DailyActivity({
  days,
  keyCounts,
  activationCounts,
}: {
  days: DayBucket[];
  keyCounts: Map<string, number>;
  activationCounts: Map<string, number>;
}) {
  const max = Math.max(
    1,
    ...days.map((day) => Math.max(keyCounts.get(day.key) ?? 0, activationCounts.get(day.key) ?? 0)),
  );
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>7-day activity</CardTitle>
          <CardDescription>Keys created and first-time device activations per day.</CardDescription>
        </div>
        <BarChart3 className="size-4 text-accent" />
      </CardHeader>
      <CardContent>
        <div className="flex items-end justify-between gap-2 sm:gap-4">
          {days.map((day) => {
            const keys = keyCounts.get(day.key) ?? 0;
            const activations = activationCounts.get(day.key) ?? 0;
            return (
              <div key={day.key} className="flex min-w-0 flex-1 flex-col items-center gap-2">
                <div className="flex h-28 w-full items-end justify-center gap-1">
                  <div
                    title={`${keys} key${keys === 1 ? "" : "s"}`}
                    className="w-1/2 max-w-7 rounded-t bg-accent/80"
                    style={{ height: `${Math.max(2, (keys / max) * 100)}%` }}
                  />
                  <div
                    title={`${activations} activation${activations === 1 ? "" : "s"}`}
                    className="w-1/2 max-w-7 rounded-t bg-info/60"
                    style={{ height: `${Math.max(2, (activations / max) * 100)}%` }}
                  />
                </div>
                <span className="text-[10px] text-muted">{day.label}</span>
              </div>
            );
          })}
        </div>
        <div className="mt-4 flex flex-wrap gap-4 text-[11px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-accent/80" /> New keys
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-info/60" /> Device activations
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

export function HealthRow({ label, value, total }: { label: string; value: number; total: number }) {
  const percent = total > 0 ? Math.min(100, (value / total) * 100) : 0;
  return (
    <div>
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted">{label}</span>
        <span className="mono text-fg">{formatNumber(value)}</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-2">
        <div className="h-full rounded-full bg-accent/70" style={{ width: `${Math.max(2, percent)}%` }} />
      </div>
    </div>
  );
}

export function MiniRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-line-soft bg-ink-2 px-3 py-2.5 text-xs">
      <span className="text-muted">{label}</span>
      <span className="mono text-fg">{value}</span>
    </div>
  );
}

export function CreditFlowRow({
  label,
  held,
  spent,
  topups,
  adjustments,
}: {
  label: string;
  held: number;
  spent: number;
  topups: number;
  adjustments: number;
}) {
  return (
    <div className="rounded-lg border border-line-soft bg-ink-2 p-3">
      <p className="text-xs font-medium text-fg">{label}</p>
      <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-muted">
        <span>Held: <span className="mono text-fg">{formatNumber(held)}</span></span>
        <span>Spent: <span className="mono text-fg">{formatNumber(spent)}</span></span>
        <span>Topped up: <span className="mono text-fg">{formatNumber(topups)}</span></span>
        <span>Adjustments: <span className="mono text-fg">{formatNumber(adjustments)}</span></span>
      </div>
    </div>
  );
}

export function ApplicationTable({ applications }: { applications: ApplicationPerformance[] }) {
  const max = Math.max(...applications.map((app) => app.keys), 1);
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Application performance</CardTitle>
          <CardDescription>Keys, active keys, and validations by application.</CardDescription>
        </div>
        <Boxes className="size-4 text-muted" />
      </CardHeader>
      <div className="hidden md:block">
        <Table>
          <THead>
            <TR>
              <TH>Application</TH>
              <TH>Keys</TH>
              <TH>Active</TH>
              <TH>Validations</TH>
              <TH>Share</TH>
            </TR>
          </THead>
          <TBody>
            {applications.length === 0 ? (
              <TR><TD colSpan={5} className="py-8 text-center text-xs text-muted">No applications with keys yet.</TD></TR>
            ) : applications.map((app) => (
              <TR key={app.id}>
                <TD className="text-xs text-fg">{app.name}</TD>
                <TD className="mono text-xs">{formatNumber(app.keys)}</TD>
                <TD className="mono text-xs text-muted">{formatNumber(app.active)}</TD>
                <TD className="mono text-xs text-muted">{formatNumber(app.validations)}</TD>
                <TD className="w-32">
                  <div className="h-1.5 overflow-hidden rounded-full bg-ink-2">
                    <div
                      className="h-full rounded-full bg-accent/70"
                      style={{ width: `${Math.max(4, (app.keys / max) * 100)}%` }}
                    />
                  </div>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>
      <div className="space-y-2 p-3 md:hidden">
        {applications.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted">No applications with keys yet.</p>
        ) : applications.map((app) => (
          <div key={app.id} className="rounded-lg border border-line-soft bg-ink-2 p-3">
            <p className="truncate text-xs font-medium text-fg">{app.name}</p>
            <div className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
              <div>
                <p className="text-muted">Keys</p>
                <p className="mono text-fg">{formatNumber(app.keys)}</p>
              </div>
              <div>
                <p className="text-muted">Active</p>
                <p className="mono text-fg">{formatNumber(app.active)}</p>
              </div>
              <div>
                <p className="text-muted">Validations</p>
                <p className="mono text-fg">{formatNumber(app.validations)}</p>
              </div>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-panel">
              <div
                className="h-full rounded-full bg-accent/70"
                style={{ width: `${Math.max(4, (app.keys / max) * 100)}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function TransactionList({ transactions, empty }: { transactions: TransactionRow[]; empty: string }) {
  if (transactions.length === 0) {
    return <p className="text-xs text-muted">{empty}</p>;
  }
  return (
    <div className="space-y-2">
      {transactions.map((transaction) => (
        <div key={transaction.id} className="flex items-center justify-between gap-3 rounded-lg border border-line-soft bg-ink-2 px-3 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Badge tone={transaction.type === "debit" ? "warning" : transaction.type === "topup" ? "success" : "neutral"}>
                {transaction.type}
              </Badge>
              <span className="mono text-xs text-fg">
                {transaction.amount > 0 ? "+" : ""}{formatNumber(transaction.amount)}
              </span>
            </div>
            <p className="mt-1 truncate text-[11px] text-muted">
              {transaction.reason ?? "No reason"} · balance {formatNumber(transaction.balanceAfter)}
            </p>
          </div>
          <span className="shrink-0 text-[10px] text-muted">{timeAgo(transaction.createdAt)}</span>
        </div>
      ))}
    </div>
  );
}
