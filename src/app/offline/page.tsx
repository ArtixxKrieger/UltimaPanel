export const metadata = { title: "Offline" };

export default function OfflinePage() {
  return (
    <div className="grid min-h-dvh place-items-center px-6">
      <div className="w-full max-w-md rounded-xl border border-line-soft bg-panel p-6 text-center">
        <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-accent">No connection</p>
        <h1 className="mt-2 text-lg font-semibold tracking-tight text-fg">Ultima Panel is offline</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          Check your network connection and try again. License data is not stored in the offline cache.
        </p>
        <a
          href="/admin"
          className="mt-5 inline-flex h-9 items-center justify-center rounded-lg bg-accent px-4 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-dim"
        >
          Try again
        </a>
      </div>
    </div>
  );
}
