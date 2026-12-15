"use client";

import { Bot, Copy, RefreshCw, Send } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { rotateAutomationTokenAction } from "@/actions/account-actions";
import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field, Input, Select } from "@/components/ui/input";

type ProductOption = { slug: string; name: string };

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
  products,
  canManageApplications,
}: {
  token: string | null;
  apiEndpoint: string;
  products: ProductOption[];
  canManageApplications: boolean;
}) {
  const router = useRouter();
  const [token, setToken] = useState(initialToken);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [productSlug, setProductSlug] = useState(products[0]?.slug ?? "your-application-slug");
  const [language, setLanguage] = useState<"node" | "python">("node");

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

  const envExample = `TELEGRAM_BOT_TOKEN=123456:replace-with-token-from-BotFather
ULTIMA_AUTOMATION_TOKEN=replace-with-token-from-this-page
ULTIMA_API_URL=${apiEndpoint}
ULTIMA_PRODUCT_SLUG=${productSlug}`;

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

  const nodeExample = `import "dotenv/config";
import { Telegraf } from "telegraf";

const bot = new Telegraf(process.env.TELEGRAM_BOT_TOKEN);
const API_URL = process.env.ULTIMA_API_URL;
const TOKEN = process.env.ULTIMA_AUTOMATION_TOKEN;
const PRODUCT = process.env.ULTIMA_PRODUCT_SLUG;

bot.command("buy", async (ctx) => {
  const days = Number(ctx.message.text.split(/\\s+/)[1] ?? 30);
  if (!Number.isInteger(days) || days < 1 || days > 36500) {
    return ctx.reply("Usage: /buy 30");
  }

  const response = await fetch(API_URL, {
    method: "POST",
    headers: {
      Authorization: \`Bearer \${TOKEN}\`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      product: PRODUCT,
      quantity: 1,
      durationDays: days,
      deviceLimit: 1,
      note: \`Telegram user \${ctx.from?.id ?? "unknown"}\`,
    }),
  });
  const data = await response.json();

  if (!data.ok) {
    return ctx.reply(\`Could not create key: \${data.message ?? response.status}\`);
  }
  const keys = data.keys.map((item) => item.key).join("\\n");
  return ctx.reply(
    \`License key:\\n\${keys}\\n\\nDuration: \${data.durationDays} days\\nCredits charged: \${data.creditsCharged}\`
  );
});

bot.launch();
console.log("Telegram bot is running. Send /buy 30 in your chat.");`;

  const pythonExample = `import os
import httpx
from telegram import Update
from telegram.ext import Application, CommandHandler, ContextTypes

API_URL = os.environ["ULTIMA_API_URL"]
TOKEN = os.environ["ULTIMA_AUTOMATION_TOKEN"]
PRODUCT = os.environ["ULTIMA_PRODUCT_SLUG"]

async def buy(update: Update, context: ContextTypes.DEFAULT_TYPE):
    try:
        days = int(context.args[0]) if context.args else 30
    except ValueError:
        await update.message.reply_text("Usage: /buy 30")
        return

    if days < 1 or days > 36500:
        await update.message.reply_text("Usage: /buy 30")
        return

    async with httpx.AsyncClient(timeout=20) as client:
        response = await client.post(
            API_URL,
            headers={"Authorization": f"Bearer {TOKEN}", "content-type": "application/json"},
            json={
                "product": PRODUCT,
                "quantity": 1,
                "durationDays": days,
                "deviceLimit": 1,
                "note": f"Telegram user {update.effective_user.id}",
            },
        )
    data = response.json()

    if not data.get("ok"):
        await update.message.reply_text(
            f"Could not create key: {data.get('message', response.status_code)}"
        )
        return

    keys = "\\n".join(item["key"] for item in data["keys"])
    await update.message.reply_text(
        f"License key:\\n{keys}\\n\\nDuration: {data['durationDays']} days\\nCredits charged: {data['creditsCharged']}"
    )

app = Application.builder().token(os.environ["TELEGRAM_BOT_TOKEN"]).build()
app.add_handler(CommandHandler("buy", buy))
app.run_polling()`;

  return (
    <>
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Personal Automation API Token</CardTitle>
            <CardDescription>
              Send <code className="mono">Authorization: Bearer &lt;TOKEN&gt;</code> to{" "}
              <code className="mono">{apiEndpoint}</code> to issue keys from external bots.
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
              Generate a token to let your external Telegram or store bot issue license keys using your panel
              account and credit balance.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Bot className="size-4 text-accent" />
            <CardTitle>Telegram bot setup guide</CardTitle>
          </div>
          <CardDescription>Follow these steps from top to bottom. No panel code changes are needed.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6 text-xs leading-relaxed text-muted">
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-line-soft bg-ink-2 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">Step 1</p>
              <p className="mt-1 font-medium text-fg">Create your automation token</p>
              <p className="mt-1">
                Click <span className="text-fg">Generate Token</span> above, then copy the token into your bot
                server&apos;s secret environment variable <code className="mono text-fg">ULTIMA_AUTOMATION_TOKEN</code>.
              </p>
            </div>
            <div className="rounded-lg border border-line-soft bg-ink-2 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">Step 2</p>
              <p className="mt-1 font-medium text-fg">Select your application</p>
              {products.length > 0 ? (
                <div className="mt-2">
                  <Field label="Application used in the examples below">
                    <Select value={productSlug} onChange={(event) => setProductSlug(event.target.value)}>
                      {products.map((product) => (
                        <option key={product.slug} value={product.slug}>
                          {product.name} ({product.slug})
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              ) : (
                <p className="mt-1 text-warning">
                  No active application found.{" "}
                  {canManageApplications ? (
                    <Link href="/admin/products" className="underline">
                      Create or enable one in Applications
                    </Link>
                  ) : (
                    "Ask the workspace owner to create or enable an application."
                  )}
                  .
                </p>
              )}
            </div>
            <div className="rounded-lg border border-line-soft bg-ink-2 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">Step 3</p>
              <p className="mt-1 font-medium text-fg">Create a Telegram bot</p>
              <p className="mt-1">
                Open Telegram, message <code className="mono text-fg">@BotFather</code>, send{" "}
                <code className="mono text-fg">/newbot</code>, and copy the bot token into{" "}
                <code className="mono text-fg">TELEGRAM_BOT_TOKEN</code>.
              </p>
            </div>
            <div className="rounded-lg border border-line-soft bg-ink-2 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">Step 4</p>
              <p className="mt-1 font-medium text-fg">Run the bot and test</p>
              <p className="mt-1">
                Save the environment file, run the code example below, then send{" "}
                <code className="mono text-fg">/buy 30</code> to your bot. Check{" "}
                <Link href="/admin/licenses" className="text-accent hover:underline">
                  Licenses
                </Link>{" "}
                to confirm the key and credit charge.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line-soft bg-ink-2 px-3 py-2">
            <span className="text-[11px] uppercase tracking-wider text-muted">API endpoint</span>
            <code className="mono break-all text-[11px] text-fg">{apiEndpoint}</code>
            <CopyButton value={apiEndpoint} label="Copy URL" />
          </div>

          <div>
            <p className="mb-2 font-medium text-fg">Environment file (.env)</p>
            <CodeBlock label=".env" code={envExample} />
            <p className="mt-1.5 text-[11px]">
              Replace both placeholder values. Keep this file on your bot server only.
            </p>
          </div>

          <div>
            <p className="mb-2 font-medium text-fg">Quick test before building the bot</p>
            <CodeBlock label="cURL" code={curlExample} />
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium text-fg">Complete Telegram bot example</p>
              <div className="flex rounded-lg border border-line bg-ink-2 p-0.5">
                <button
                  type="button"
                  onClick={() => setLanguage("node")}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium ${language === "node" ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"}`}
                >
                  Node.js
                </button>
                <button
                  type="button"
                  onClick={() => setLanguage("python")}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium ${language === "python" ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"}`}
                >
                  Python
                </button>
              </div>
            </div>
            {language === "node" ? (
              <div className="space-y-2">
                <CodeBlock label="Install · npm install telegraf dotenv" code="npm install telegraf dotenv" />
                <CodeBlock label="bot.mjs" code={nodeExample} />
                <p className="text-[11px]">
                  Run with <code className="mono text-fg">node bot.mjs</code> (Node.js 20+).
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <CodeBlock
                  label="Install · pip install python-telegram-bot httpx"
                  code="pip install python-telegram-bot httpx"
                />
                <CodeBlock label="bot.py" code={pythonExample} />
                <p className="text-[11px]">
                  Run with <code className="mono text-fg">python bot.py</code> (Python 3.10+).
                </p>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-accent/25 bg-accent/10 px-3 py-2 text-[11px] text-accent">
            <Send className="mr-1.5 inline size-3.5" />
            The bot command <code className="mono">/buy 30</code> issues a 30-day key and returns it in Telegram.
            The token uses your account permissions and credits. Rotate it immediately if it ever leaks; never put
            it in a browser, client app, or Telegram message.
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
