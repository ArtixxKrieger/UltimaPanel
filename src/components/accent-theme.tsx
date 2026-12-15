"use client";

import { useEffect } from "react";

export function AccentTheme({
  accent,
  accentDim,
  accentInk,
}: {
  accent: string;
  accentDim: string;
  accentInk: string;
}) {
  useEffect(() => {
    const root = document.documentElement;
    const previous = {
      accent: root.style.getPropertyValue("--color-accent"),
      accentDim: root.style.getPropertyValue("--color-accent-dim"),
      accentInk: root.style.getPropertyValue("--color-accent-ink"),
    };
    root.style.setProperty("--color-accent", accent);
    root.style.setProperty("--color-accent-dim", accentDim);
    root.style.setProperty("--color-accent-ink", accentInk);
    return () => {
      for (const [property, value] of [
        ["--color-accent", previous.accent],
        ["--color-accent-dim", previous.accentDim],
        ["--color-accent-ink", previous.accentInk],
      ] as const) {
        if (value) root.style.setProperty(property, value);
        else root.style.removeProperty(property);
      }
    };
  }, [accent, accentDim, accentInk]);

  return null;
}
