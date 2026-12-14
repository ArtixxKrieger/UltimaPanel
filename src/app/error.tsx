"use client";

import { AlertTriangle, Loader2, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const autoRetried = useRef(false);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    console.error(error);
  }, [error]);

  useEffect(() => {
    if (autoRetried.current) return;
    autoRetried.current = true;
    const timer = window.setTimeout(() => retry(), 750);
    return () => window.clearTimeout(timer);
  }, [retry]);

  function tryAgain() {
    setRetrying(true);
    retry();
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-ink px-6">
      <div className="w-full max-w-md rounded-xl border border-line bg-panel p-6 text-center">
        <span className="mx-auto grid size-11 place-items-center rounded-full border border-warning/30 bg-warning/10 text-warning">
          <AlertTriangle className="size-5" />
        </span>
        <h1 className="mt-4 text-base font-semibold text-fg">This page could not load</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
          Your login is still active. This is usually brief while a database update or deployment finishes.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={tryAgain}
            disabled={retrying}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-medium text-accent-ink transition-colors hover:bg-accent-dim disabled:opacity-60"
          >
            {retrying ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
            {retrying ? "Retrying…" : "Try again"}
          </button>
          <Link
            href="/admin"
            className="inline-flex h-9 items-center rounded-lg border border-line bg-panel-2 px-3 text-xs font-medium text-fg transition-colors hover:border-[#3a4048]"
          >
            Open console
          </Link>
        </div>
      </div>
    </div>
  );
}
