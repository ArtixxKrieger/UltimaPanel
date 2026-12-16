"use client";

import { useEffect } from "react";

type NavigatorWithHints = Navigator & {
  deviceMemory?: number;
  connection?: { saveData?: boolean };
};

export function PerformanceMode() {
  useEffect(() => {
    const navigatorWithHints = navigator as NavigatorWithHints;
    const cores = navigator.hardwareConcurrency ?? 8;
    const memory = navigatorWithHints.deviceMemory;
    const saveData = Boolean(navigatorWithHints.connection?.saveData);
    const lowEnd = saveData || (memory !== undefined && memory <= 2) || cores <= 4;
    if (lowEnd) document.documentElement.dataset.performance = "low";
    else delete document.documentElement.dataset.performance;
  }, []);

  return null;
}
