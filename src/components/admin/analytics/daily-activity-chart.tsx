"use client";

import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatNumber } from "@/lib/utils";

export type DailyActivityPoint = {
  key: string;
  label: string;
  keys: number;
  activations: number;
};

type SeriesKey = "keys" | "activations";

const SERIES: {
  key: SeriesKey;
  label: string;
  color: string;
}[] = [
  { key: "keys", label: "New keys", color: "var(--color-accent)" },
  { key: "activations", label: "Device activations", color: "var(--color-info)" },
];

function niceStep(raw: number) {
  const exponent = Math.floor(Math.log10(raw));
  const fraction = raw / 10 ** exponent;
  const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return niceFraction * 10 ** exponent;
}

function buildScale(maxValue: number) {
  const rawMax = Math.max(1, maxValue);
  const step = Math.max(1, niceStep(rawMax / 4));
  const top = Math.ceil(rawMax / step) * step;
  const count = Math.max(1, Math.round(top / step));
  const ticks = Array.from({ length: count + 1 }, (_, index) => index * step);
  return { top, ticks };
}

function dayTitle(point: DailyActivityPoint) {
  const date = new Date(`${point.key}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return point.label;
  const formatted = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
  return `${point.label}, ${formatted}`;
}

function plural(count: number, singular: string, pluralLabel: string) {
  return `${formatNumber(count)} ${count === 1 ? singular : pluralLabel}`;
}

export function DailyLineChart({ points }: { points: DailyActivityPoint[] }) {
  const gradientId = useId();
  const [visible, setVisible] = useState<Record<SeriesKey, boolean>>({
    keys: true,
    activations: true,
  });
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const activeSeries = SERIES.filter((series) => visible[series.key]);
  const hasSeries = activeSeries.length > 0;

  const maxValue = useMemo(() => {
    if (!hasSeries) return 1;
    return Math.max(
      1,
      ...points.flatMap((point) =>
        activeSeries.map((series) => point[series.key]),
      ),
    );
  }, [activeSeries, hasSeries, points]);

  const { top, ticks } = useMemo(() => buildScale(maxValue), [maxValue]);

  const plotted = activeSeries.map((series) => {
    const coords = points.map((point, index) => ({
      index,
      x: points.length > 0 ? ((index + 0.5) / points.length) * 100 : 50,
      y: 100 - Math.min(100, Math.max(0, (point[series.key] / top) * 100)),
    }));
    const linePath = coords
      .map((coord, index) => `${index === 0 ? "M" : "L"}${coord.x.toFixed(2)},${coord.y.toFixed(2)}`)
      .join(" ");
    const first = coords[0];
    const last = coords[coords.length - 1];
    const areaPath =
      coords.length > 0 && first && last
        ? `${linePath} L${last.x.toFixed(2)},100 L${first.x.toFixed(2)},100 Z`
        : "";
    return { series, coords, linePath, areaPath };
  });

  const totals = useMemo(
    () =>
      Object.fromEntries(
        SERIES.map((series) => [
          series.key,
          points.reduce((sum, point) => sum + point[series.key], 0),
        ]),
      ) as Record<SeriesKey, number>,
    [points],
  );

  const hasData = activeSeries.some((series) => totals[series.key] > 0);
  const activePoint = activeIndex !== null ? points[activeIndex] : undefined;
  const activeX =
    activeIndex !== null && points.length > 0
      ? ((activeIndex + 0.5) / points.length) * 100
      : 0;

  function toggleSeries(key: SeriesKey) {
    setVisible((current) => ({ ...current, [key]: !current[key] }));
  }

  function indexFromPointer(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || points.length === 0) return null;
    const ratio = (event.clientX - rect.left) / rect.width;
    return Math.min(points.length - 1, Math.max(0, Math.floor(ratio * points.length)));
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "touch") return;
    const index = indexFromPointer(event);
    if (index !== null) setActiveIndex(index);
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    const index = indexFromPointer(event);
    if (index !== null) setActiveIndex(index);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (points.length === 0) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setActiveIndex((current) => {
        const base = current ?? (event.key === "End" ? points.length - 1 : 0);
        if (event.key === "Home") return 0;
        if (event.key === "End") return points.length - 1;
        if (event.key === "ArrowLeft") return Math.max(0, base - 1);
        return Math.min(points.length - 1, base + 1);
      });
    }
  }

  return (
    <div className="min-w-0">
      <div className="flex gap-2">
        <div className="flex h-44 w-7 shrink-0 flex-col justify-between py-0.5 text-right text-[10px] leading-none text-muted sm:h-52">
          {ticks
            .slice()
            .reverse()
            .map((tick) => (
              <span key={tick} className="mono">
                {formatNumber(tick)}
              </span>
            ))}
        </div>
        <div
          role="group"
          tabIndex={0}
          aria-label="7-day activity line chart. Use left and right arrow keys to inspect days."
          onPointerMove={handlePointerMove}
          onPointerLeave={(event) => {
            if (event.pointerType !== "touch") setActiveIndex(null);
          }}
          onPointerDown={handlePointerDown}
          onFocus={() => setActiveIndex((current) => current ?? Math.max(0, points.length - 1))}
          onBlur={() => setActiveIndex(null)}
          onKeyDown={handleKeyDown}
          className="relative h-44 min-w-0 flex-1 cursor-crosshair touch-manipulation rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-accent/40 sm:h-52"
        >
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible"
            aria-hidden="true"
          >
            <defs>
              {activeSeries.map((series) => (
                <linearGradient
                  key={series.key}
                  id={`${gradientId}-${series.key}`}
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop offset="0%" style={{ stopColor: series.color, stopOpacity: 0.24 }} />
                  <stop offset="100%" style={{ stopColor: series.color, stopOpacity: 0 }} />
                </linearGradient>
              ))}
            </defs>
            {ticks.map((tick) => {
              const y = 100 - (tick / top) * 100;
              return (
                <line
                  key={tick}
                  x1="0"
                  x2="100"
                  y1={y}
                  y2={y}
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
            {activePoint ? (
              <line
                x1={activeX}
                x2={activeX}
                y1="0"
                y2="100"
                stroke="rgba(255,255,255,0.18)"
                strokeWidth="1"
                strokeDasharray="3 3"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {plotted.map(({ series, linePath, areaPath }) => (
              <g key={series.key}>
                {areaPath ? <path d={areaPath} fill={`url(#${gradientId}-${series.key})`} /> : null}
                {linePath ? (
                  <path
                    d={linePath}
                    fill="none"
                    stroke={series.color}
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                ) : null}
              </g>
            ))}
          </svg>

          {plotted.map(({ series, coords }) =>
            coords.map((coord) => {
              const active = activeIndex === coord.index;
              return (
                <span
                  key={`${series.key}-${coord.index}`}
                  aria-hidden="true"
                  className="pointer-events-none absolute rounded-full border border-panel transition-transform duration-150 motion-reduce:transition-none"
                  style={{
                    left: `${coord.x}%`,
                    top: `${coord.y}%`,
                    width: active ? 10 : 7,
                    height: active ? 10 : 7,
                    backgroundColor: series.color,
                    opacity: activeIndex === null || active ? 1 : 0.65,
                    transform: "translate(-50%, -50%)",
                  }}
                />
              );
            }),
          )}

          {activePoint && activeSeries.length > 0 ? (
            <div
              className="pointer-events-none absolute top-1 z-10 w-max -translate-x-1/2 rounded-lg border border-line bg-panel/95 px-2.5 py-1.5 text-[10px] leading-relaxed shadow-lg backdrop-blur"
              style={{ left: `clamp(76px, ${activeX}%, calc(100% - 76px))` }}
            >
              <p className="font-medium text-fg">{dayTitle(activePoint)}</p>
              {activeSeries.map((series) => (
                <p key={series.key} className="mt-0.5 flex items-center gap-1.5 text-muted">
                  <span
                    className="size-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: series.color }}
                  />
                  {series.key === "keys"
                    ? plural(activePoint.keys, "new key", "new keys")
                    : plural(activePoint.activations, "activation", "activations")}
                </p>
              ))}
            </div>
          ) : null}

          {!hasSeries ? (
            <div className="pointer-events-none absolute inset-0 grid place-items-center text-[11px] text-muted">
              Select a series to display.
            </div>
          ) : !hasData ? (
            <div className="pointer-events-none absolute inset-0 grid place-items-center text-[11px] text-muted">
              No activity in the last 7 days.
            </div>
          ) : null}
        </div>
      </div>

      <div className="ml-9 mt-1.5 flex">
        {points.map((point, index) => (
          <button
            key={point.key}
            type="button"
            onMouseEnter={() => setActiveIndex(index)}
            onMouseLeave={() => setActiveIndex((current) => (current === index ? null : current))}
            onPointerDown={() => setActiveIndex(index)}
            onFocus={() => setActiveIndex(index)}
            onBlur={() => setActiveIndex((current) => (current === index ? null : current))}
            aria-label={`${dayTitle(point)}: ${plural(point.keys, "new key", "new keys")}, ${plural(point.activations, "activation", "activations")}`}
            className={`min-w-0 flex-1 rounded-md py-1 text-center text-[10px] transition-colors ${
              activeIndex === index ? "font-semibold text-fg" : "text-muted hover:text-fg"
            }`}
          >
            {point.label}
          </button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-muted">
        {SERIES.map((series) => {
          const active = visible[series.key];
          return (
            <button
              key={series.key}
              type="button"
              onClick={() => toggleSeries(series.key)}
              aria-pressed={active}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 transition-colors ${
                active
                  ? "border-line-soft bg-white/[0.04] text-fg"
                  : "border-transparent text-muted/60 hover:text-fg"
              }`}
            >
              <span
                className="size-2 rounded-full"
                style={{ backgroundColor: series.color, opacity: active ? 1 : 0.35 }}
              />
              {series.label}
              <span className="mono text-[10px] text-muted">{formatNumber(totals[series.key])}</span>
            </button>
          );
        })}
      </div>

      <table className="sr-only">
        <caption>7-day activity</caption>
        <thead>
          <tr>
            <th>Day</th>
            <th>New keys</th>
            <th>Device activations</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.key}>
              <td>{dayTitle(point)}</td>
              <td>{formatNumber(point.keys)}</td>
              <td>{formatNumber(point.activations)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
