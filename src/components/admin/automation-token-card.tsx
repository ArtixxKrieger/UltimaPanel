"use client";

import { Copy, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { rotateAutomationTokenAction } from "@/actions/account-actions";
import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";

function CodeBlock({ code, label }: { code: string; label: string }) {
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-ink-2">
      <div className="flex items-center justify-between gap-2 border-b border-line-soft px-3 py-2">
        <span className="text-[11px] font-medium text-muted">{label}</span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(code).then(
              () => toast.success("Copied."),
              () => toast.error("Clipboard unavailable."),
            );
          }}
          className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-fg"
        >
          <Copy className="size-3.5" />
          Copy
        </button>
      </div>
      <pre className="mono overflow-x-auto p-3 text-[11px] leading-relaxed text-fg/85">{code}</pre>
    </div>
  );
}

export function AutomationTokenCard({
  token: initialToken,
  apiEndpoint,
  productSlug,
}: {
  token: string | null;
  apiEndpoint: string;
  productSlug: string;
}) {
  const router = useRouter();
  const [token, setToken] = useState(initialToken);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function rotate() {
    startTransition(async () => {
      const result = await rotateAutomationTokenAction();
      if (!result.ok || !result.token) {
        toast.error(result.message ?? "Could not rotate the token.");
        return;
      }
      setToken(result.token);
      setConfirmOpen(false);
      toast.success(result.message ?? "Automation token saved.");
      router.refresh();
    });
  }

  const curlExample = `curl --fail-with-body -X POST '${apiEndpoint}' \\
  -H 'Authorization: Bearer YOUR_AUTOMATION_TOKEN' \\
  -H 'content-type: application/json' \\
  -d '{
    "product": "${productSlug}",
    "quantity": 1,
    "durationDays": 30,
    "deviceLimit": 1,
    "note": "Telegram order #1234"
  }'`;

  const botExample = `// Node.js example inside your Telegram bot
const response = await fetch("${apiEndpoint}", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.ULTIMA_AUTOMATION_TOKEN}\`,
    "content-type": "application/json",
  },
  body: JSON.stringify({
    product: "${productSlug}",
    quantity: 1,
    durationDays: 30,
    deviceLimit: 1,
  }),
});

const data = await response.json();
if (!data.ok) throw new Error(data.message);

// send data.keys.map((item) => item.key).join("\\n") back to the Telegram user`;

  return (
    <>
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Personal Automation API Token</CardTitle>
            <CardDescription>
              POST {apiEndpoint} with{" "}
              <code className="mono">Authorization: Bearer &lt;TOKEN&gt;</code> to issue keys from external
              store or Telegram bots.
            </CardDescription>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setConfirmOpen(true)} disabled={pending}>
            <RefreshCw className="size-3.5" />
            {token ? "Rotate Token" : "Generate Token"}
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {token ? (
            <>
              <div className="flex items-center gap-2">
                <Input value={token} readOnly aria-readonly="true" className="mono text-[12px]" />
                <CopyButton value={token} label="Copy" className="shrink-0" />
              </div>
              <p className="text-[11px] leading-relaxed text-muted">
                Rotating immediately invalidates the previous token. Treat this token like a password.
              </p>
            </>
          ) : (
            <p className="text-xs leading-relaxed text-muted">
              Generate a token to let your external bots issue license keys using your panel account and credit
              balance.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Automation API quick guide</CardTitle>
            <CardDescription>Set up an external bot in four steps.</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-5 text-xs leading-relaxed text-muted">
          <ol className="list-decimal space-y-2 pl-5">
            <li>
              Click <span className="text-fg">Generate Token</span> (or <span className="text-fg">Rotate Token</span>)
              above and copy the token into your bot&apos;s server environment as{" "}
              <code className="mono text-fg">ULTIMA_AUTOMATION_TOKEN</code>.
            </li>
            <li>
              Make sure the application exists in{" "}
              <a href="/admin/products" className="text-accent hover:underline">
                Applications
              </a>
              . Its API ID (slug) is{" "}
              <code className="mono text-fg">{productSlug}</code>. You can also send{" "}
              <code className="mono text-fg">productId</code> instead.
            </li>
            <li>
              From your bot server, send a JSON request to the endpoint below with the token in the{" "}
              <code className="mono text-fg">Authorization</code> header.
            </li>
            <li>
              Read <code className="mono text-fg">keys</code> from the response and send those key strings to your
              customer. Plaintext keys are returned once.
            </li>
          </ol>

          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line-soft bg-ink-2 px-3 py-2">
            <span className="text-[11px] uppercase tracking-wider text-muted">Endpoint</span>
            <code className="mono break-all text-[11px] text-fg">{apiEndpoint}</code>
            <CopyButton value={apiEndpoint} label="Copy URL" />
          </div>

          <CodeBlock label="1 · Test with cURL" code={curlExample} />
          <CodeBlock label="2 · Issue keys from a Telegram bot" code={botExample} />

          <div className="rounded-lg border border-warning/25 bg-warning/10 px-3 py-2 text-[11px] text-warning">
            Keep the token on your bot server only. Never put it in a browser, Telegram message, or client app.
            The token uses your account permissions and credit balance — rotate it immediately if it leaks.
          </div>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={rotate}
        title={token ? "Rotate automation token?" : "Generate automation token?"}
        description={
          token
            ? "The current token will stop working immediately. Any bot using it must be updated with the new token."
            : "This token will act as your panel account for key issuance through the automation API."
        }
        confirmLabel={token ? "Rotate token" : "Generate token"}
        pendingLabel="Saving…"
        pending={pending}
      />
    </>
  );
}
