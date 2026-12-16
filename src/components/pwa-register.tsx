"use client";

import { useEffect } from "react";

const SW_UPDATE_INTERVAL_MS = 30 * 60 * 1000;

export function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    let active = true;
    let registration: ServiceWorkerRegistration | null = null;
    let lastUpdate = Date.now();

    const onVisibilityChange = () => {
      if (!active || !registration || document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastUpdate < SW_UPDATE_INTERVAL_MS) return;
      lastUpdate = now;
      registration.update().catch(() => {});
    };

    const register = () => {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then((value) => {
          if (active) registration = value;
        })
        .catch((error: unknown) => {
          console.warn("[pwa] Service worker registration failed", error);
        });
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    if (document.readyState === "complete") {
      register();
    } else {
      window.addEventListener("load", register, { once: true });
    }

    return () => {
      active = false;
      window.removeEventListener("load", register);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  return null;
}
