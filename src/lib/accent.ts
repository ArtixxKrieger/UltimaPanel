export const DEFAULT_ACCENT_COLOR = "#c8f75a";

export const ACCENT_PRESETS = [
  { name: "Lime", value: "#c8f75a" },
  { name: "Cyan", value: "#5ce1e6" },
  { name: "Violet", value: "#a78bfa" },
  { name: "Rose", value: "#fb7185" },
  { name: "Amber", value: "#fbbf24" },
  { name: "Blue", value: "#60a5fa" },
] as const;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function isValidAccentColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR.test(value);
}

export function normalizeAccentColor(value: unknown): string {
  return isValidAccentColor(value) ? value.toLowerCase() : DEFAULT_ACCENT_COLOR;
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = normalizeAccentColor(hex).slice(1);
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

function rgbToHex(red: number, green: number, blue: number): string {
  const channel = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0");
  return `#${channel(red)}${channel(green)}${channel(blue)}`;
}

function shadeHex(hex: string, amount: number): string {
  const [red, green, blue] = hexToRgb(hex);
  const target = amount < 0 ? 0 : 255;
  const ratio = Math.min(1, Math.abs(amount));
  const mix = (value: number) => value + (target - value) * ratio;
  return rgbToHex(mix(red), mix(green), mix(blue));
}

function relativeLuminance(hex: string): number {
  const [red, green, blue] = hexToRgb(hex).map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function accentTokens(color: unknown) {
  const accent = normalizeAccentColor(color);
  return {
    accent,
    accentDim: shadeHex(accent, -0.18),
    accentInk: relativeLuminance(accent) > 0.36 ? "#0a1000" : "#f8faf7",
  };
}
