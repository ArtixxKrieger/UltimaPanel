import {
  ArrowRight,
  Boxes,
  Radio,
  Store,
} from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { PwaInstallButton } from "@/components/pwa-install-button";
import { panelFeatureGroups } from "@/lib/feature-catalog";

export default function Home() {
  return (
    <div className="min-h-dvh overflow-x-hidden">
      <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-ink/55 pt-[env(safe-area-inset-top)] backdrop-blur-2xl backdrop-saturate-150">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-2 px-3 sm:px-5">
          <Link href="/" className="min-w-0 shrink">
            <Logo className="[&>img]:size-8 sm:[&>img]:size-10 [&>span]:hidden min-[340px]:[&>span]:inline" />
          </Link>
          <nav className="hidden items-center gap-6 text-[13px] text-muted md:flex">
            <a href="#features" className="transition-colors hover:text-fg">
              Features
            </a>
            <a href="#api" className="transition-colors hover:text-fg">
              API
            </a>
            <a href="#resellers" className="transition-colors hover:text-fg">
              Resellers
            </a>
          </nav>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <PwaInstallButton />
            <Link
              href="/auth/sign-in"
              className="inline-flex h-10 items-center whitespace-nowrap px-2 text-xs text-muted transition-colors hover:text-fg sm:px-2.5 sm:text-[13px]"
            >
              Sign in
            </Link>
            <Link
              href="/auth/sign-up"
              className="inline-flex h-10 items-center gap-1 whitespace-nowrap rounded-lg bg-accent px-2.5 text-[11px] font-semibold text-accent-ink transition-colors hover:bg-accent-dim sm:gap-1.5 sm:px-3 sm:text-xs"
            >
              Get started
              <ArrowRight className="size-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <section className="relative isolate overflow-hidden">
        <div className="grid-fade absolute inset-0 -z-10" />
        <div className="mx-auto grid w-full max-w-6xl gap-12 px-5 pb-16 pt-16 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:pb-24 lg:pt-24">
          <div>
            <p className="glass-pill inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] text-muted">
              <span className="size-1.5 rounded-full bg-accent" />
              License control plane for software teams
            </p>
            <h1 className="mt-5 text-balance text-[2.6rem] font-semibold leading-[1.05] tracking-[-0.03em] text-fg sm:text-6xl">
              Keys that hold.
              <br />
              <span className="text-muted">Devices that can&apos;t share.</span>
            </h1>
            <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-muted">
              Ultima is the panel behind your app&apos;s license keys: bulk generation, hardware binding,
              start-on-activation expiry, reseller credits, and an isolated validation endpoint for each
              application. Keys are hashed and encrypted — never stored in plaintext.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link
                href="/admin"
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-accent px-5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-dim"
              >
                Open the console
                <ArrowRight className="size-4" />
              </Link>
            </div>
            <dl className="mt-9 grid max-w-md grid-cols-3 gap-4 border-t border-line-soft pt-5">
              <Stat value="0" label="plaintext keys stored" />
              <Stat value="1" label="endpoint per app" />
              <Stat value="500" label="keys per batch" />
            </dl>
          </div>

          <ProductMock />
        </div>
      </section>

      <section id="features" className="border-t border-line-soft">
        <div className="mx-auto w-full max-w-6xl px-5 py-16 lg:py-20">
          <div className="max-w-xl">
            <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-accent">Control plane</p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
              Everything a key needs after you sell it.
            </h2>
            <p className="mt-3 text-[14px] leading-relaxed text-muted">
              Built for desktop tools and game utilities where a key is a device seat, not a login.
            </p>
          </div>
          <div className="mt-8 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {panelFeatureGroups.map(({ icon: Icon, title, features: groupFeatures }) => (
              <section key={title} className="glass-card rounded-2xl p-4">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-panel-2 text-accent">
                    <Icon className="size-4" />
                  </span>
                  <h3 className="text-[13px] font-semibold text-fg">{title}</h3>
                </div>
                <ul className="mt-3 space-y-2.5 border-t border-white/[0.06] pt-3">
                  {groupFeatures.map((feature) => (
                    <li key={feature.title} className="text-[11px] leading-relaxed">
                      <span className="font-medium text-fg">{feature.title}</span>
                      <span className="text-muted"> — {feature.body}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      </section>

      <section id="api" className="border-t border-line-soft bg-ink-2/40">
        <div className="mx-auto grid w-full max-w-6xl gap-10 px-5 py-16 lg:grid-cols-2 lg:items-center lg:py-20">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-accent">One call</p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
              Your client asks. The panel decides.
            </h2>
            <p className="mt-3 text-[14px] leading-relaxed text-muted">
              No SDK lock-in. Sign each request with the application HMAC key, send the license key and a device
              fingerprint, and read a signed verdict. Rate limits are enforced per IP and per key so brute forcing
              costs more than buying a key.
            </p>
            <ul className="mt-6 space-y-2.5 text-xs text-muted">
              {["Mandatory HMAC-SHA256 request signing", "Fail-closed at the key's device limit", "Expiry and revocation checked on every call", "Per-IP and per-key throttling"].map(
                (item) => (
                  <li key={item} className="flex items-center gap-2">
                    <span className="size-1.5 rounded-full bg-accent" />
                    {item}
                  </li>
                ),
              )}
            </ul>
          </div>
          <div className="glass-card overflow-hidden rounded-2xl">
            <div className="flex items-center gap-1.5 border-b border-line-soft px-4 py-2.5">
              <span className="size-2 rounded-full bg-[#3a3f46]" />
              <span className="size-2 rounded-full bg-[#3a3f46]" />
              <span className="size-2 rounded-full bg-[#3a3f46]" />
              <span className="mono ml-2 text-[10px] text-muted">POST /api/v1/projects/&lt;projectId&gt;/applications/&lt;applicationSlug&gt;/validate</span>
            </div>
            <pre className="mono max-w-full overflow-x-auto whitespace-pre-wrap break-all p-3 text-[10px] leading-[1.7] text-fg/80 sm:whitespace-pre sm:break-normal sm:p-4 sm:text-[11px]">
{`POST https://<app>/api/v1/projects/<projectId>/applications/<applicationSlug>/validate
content-type: application/json
x-ultima-timestamp: 1767225600
x-ultima-nonce: <unique nonce>
x-ultima-signature: <HMAC-SHA256 over method, path, timestamp, nonce, and body hash>

{
  "key": "ULTA-7K3QM-2XZ9P-...",
  "hwid": "sha256-of-device",
  "appVersion": "1.0.0"
}

{
  "valid": true,
  "code": "valid",
  "license": {
    "product": "Pro Suite",
    "planDays": 30,
    "expiresAt": "2027-01-13T...",
    "deviceLimit": 1,
    "activeDevices": 1
  }
}

// Response headers include an ECDSA P-256 signature over the raw body.`}
            </pre>
          </div>
        </div>
      </section>

      <section id="resellers" className="border-t border-line-soft">
        <div className="mx-auto w-full max-w-6xl px-5 py-16 lg:py-20">
          <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-accent">Distribution</p>
              <h2 className="mt-3 text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
                Let partners sell. Keep the switchboard.
              </h2>
              <p className="mt-3 text-[14px] leading-relaxed text-muted">
                Give partners a login and credits. They generate keys inside your workspace with access limited to
                their own keys, while every issue remains attributed to them.
              </p>
              <div className="mt-6 flex flex-wrap gap-2 text-[11px] text-muted">
                <Pill icon={<Store className="size-3" />}>Email-based access</Pill>
                <Pill icon={<Radio className="size-3" />}>Product-based credits</Pill>
                <Pill icon={<Boxes className="size-3" />}>Attribution</Pill>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                { label: "Top up", value: "+250 credits", detail: "Bank transfer cleared" },
                { label: "Mint", value: "10 keys · 30d", detail: "Reseller workspace" },
                { label: "Bind", value: "New device", detail: "HWID tracked on activation" },
                { label: "Audit", value: "reseller.debit", detail: "Balance 240 after" },
              ].map((item) => (
                <div key={item.label} className="glass-card rounded-2xl p-4">
                  <p className="text-[10px] uppercase tracking-wider text-muted">{item.label}</p>
                  <p className="mono mt-1 text-sm text-fg">{item.value}</p>
                  <p className="mt-1 text-[11px] text-muted">{item.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="border-t border-white/[0.06]">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-start justify-between gap-6 px-5 py-14 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-fg">Start issuing keys in minutes.</h2>
            <p className="mt-1 text-[13px] text-muted">Create the owner account, add your team, then create products and keys.</p>
          </div>
          <Link
            href="/auth/sign-up"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-accent px-5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-dim"
          >
            Create an account
            <ArrowRight className="size-4" />
          </Link>
        </div>
      </section>

      <footer className="border-t border-line-soft">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-3 px-5 py-6 text-[11px] text-muted sm:flex-row">
          <Logo />
          <p>Keys hashed with SHA-256 and encrypted for secure recovery.</p>
          <div className="flex items-center gap-4">
            <Link href="/auth/sign-in" className="hover:text-fg">
              Sign in
            </Link>
            <Link href="/admin" className="hover:text-fg">
              Console
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <dt className="mono text-lg font-semibold text-fg">{value}</dt>
      <dd className="mt-0.5 text-[10px] uppercase tracking-wider text-muted">{label}</dd>
    </div>
  );
}

function Pill({ children, icon }: { children: React.ReactNode; icon: React.ReactNode }) {
  return (
    <span className="glass-pill inline-flex items-center gap-1.5 rounded-full px-2.5 py-1">
      <span className="text-accent">{icon}</span>
      {children}
    </span>
  );
}

function ProductMock() {
  const rows = [
    { key: "ULTA-7K3QM-2XZ9P", product: "Pro Suite", state: "active", device: "9f2c…" },
    { key: "ULTA-B48NV-QW1RT", product: "Pro Suite", state: "active", device: "3ab1…" },
    { key: "ULTA-J5XM2-8LKDP", product: "Lite", state: "expired", device: "—" },
    { key: "ULTA-R9TVC-4HN6Z", product: "Lite", state: "revoked", device: "77de…" },
  ];

  return (
    <div className="glass-card glow-accent rounded-2xl p-3">
      <div className="flex items-center justify-between rounded-lg border border-line-soft bg-ink-2 px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span className="size-1.5 rounded-full bg-accent" />
          <span className="text-[11px] font-medium text-fg">Licenses</span>
          <span className="mono rounded bg-panel-2 px-1.5 text-[10px] text-muted">1,284</span>
        </div>
        <span className="rounded-md bg-accent px-2 py-1 text-[10px] font-semibold text-accent-ink">Generate</span>
      </div>
      <div className="mt-2 overflow-hidden rounded-lg border border-line-soft">
        <div className="grid grid-cols-[1.4fr_1fr_0.8fr] gap-2 border-b border-line-soft bg-ink-2/60 px-3 py-2 text-[9px] uppercase tracking-wider text-muted sm:grid-cols-[1.5fr_1fr_0.8fr_0.6fr]">
          <span>Key</span>
          <span>Product</span>
          <span>Status</span>
          <span className="hidden sm:block">HWID</span>
        </div>
        {rows.map((row) => (
          <div
            key={row.key}
            className="grid grid-cols-[1.4fr_1fr_0.8fr] items-center gap-2 border-b border-line-soft px-3 py-2.5 text-[10px] last:border-0 sm:grid-cols-[1.5fr_1fr_0.8fr_0.6fr]"
          >
            <span className="mono truncate text-fg/85">{row.key}</span>
            <span className="truncate text-muted">{row.product}</span>
            <span
              className={
                row.state === "active"
                  ? "text-accent"
                  : row.state === "expired"
                    ? "text-warning"
                    : "text-danger"
              }
            >
              {row.state}
            </span>
            <span className="mono hidden text-muted sm:block">{row.device}</span>
          </div>
        ))}
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {[
          { label: "Checked today", value: "312" },
          { label: "Expiring 7d", value: "18" },
          { label: "Devices", value: "947" },
        ].map((item) => (
          <div key={item.label} className="rounded-lg border border-line-soft bg-ink-2 px-2.5 py-2">
            <p className="text-[9px] uppercase tracking-wider text-muted">{item.label}</p>
            <p className="mono text-xs text-fg">{item.value}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
