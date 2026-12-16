function formatValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null) return "null";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function LogMetadata({ metadata }: { metadata: unknown }) {
  if (metadata === null || metadata === undefined) {
    return <span className="text-xs text-muted">—</span>;
  }

  const entries =
    typeof metadata === "object" && !Array.isArray(metadata)
      ? Object.entries(metadata as Record<string, unknown>)
      : [];

  if (entries.length === 0) {
    return (
      <code className="mono inline-block max-w-full whitespace-pre-wrap break-all rounded-md border border-line-soft bg-ink-2 px-2 py-1 text-[11px] leading-relaxed text-fg/85">
        {formatValue(metadata)}
      </code>
    );
  }

  return (
    <div className="flex min-w-0 flex-wrap gap-1.5">
      {entries.map(([key, value]) => (
        <code
          key={key}
          className="mono inline-block max-w-full whitespace-pre-wrap break-all rounded-md border border-line-soft bg-ink-2 px-2 py-1 text-[11px] leading-relaxed text-fg/85"
        >
          <span className="text-muted">{key}:</span> {formatValue(value)}
        </code>
      ))}
    </div>
  );
}
