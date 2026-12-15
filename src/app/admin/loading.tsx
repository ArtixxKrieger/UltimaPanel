export default function AdminLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading page">
      <div className="space-y-2">
        <div className="h-6 w-40 animate-pulse rounded-md bg-panel-2" />
        <div className="h-3 w-80 max-w-full animate-pulse rounded bg-panel-2/70" />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="rounded-xl border border-line-soft bg-panel/60 p-4">
            <div className="flex items-center justify-between">
              <div className="h-2.5 w-20 animate-pulse rounded bg-panel-2" />
              <div className="size-4 animate-pulse rounded bg-panel-2/70" />
            </div>
            <div className="mt-3 h-7 w-24 animate-pulse rounded bg-panel-2" />
            <div className="mt-2 h-2.5 w-28 animate-pulse rounded bg-panel-2/60" />
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-line-soft bg-panel/50 p-5">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="h-4 w-36 animate-pulse rounded bg-panel-2" />
            <div className="h-2.5 w-56 max-w-full animate-pulse rounded bg-panel-2/60" />
          </div>
          <div className="h-8 w-24 animate-pulse rounded-lg bg-panel-2" />
        </div>
        <div className="mt-6 space-y-3">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="grid grid-cols-[1.4fr_1fr_0.7fr_0.8fr] items-center gap-4">
              <div className="h-3 animate-pulse rounded bg-panel-2/80" />
              <div className="h-3 animate-pulse rounded bg-panel-2/60" />
              <div className="h-5 w-16 animate-pulse rounded-md bg-panel-2/70" />
              <div className="h-3 animate-pulse rounded bg-panel-2/50" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
