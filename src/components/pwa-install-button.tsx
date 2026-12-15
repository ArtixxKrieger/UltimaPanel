"use client";

import { Download } from "lucide-react";
import { useEffect, useState } from "react";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function PwaInstallButton() {
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setPromptEvent(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!promptEvent) return null;

  async function install() {
    if (!promptEvent) return;
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === "accepted") setPromptEvent(null);
  }

  return (
    <button
      type="button"
      onClick={install}
      aria-label="Install Ultima Panel as an app"
      className="inline-flex size-10 items-center justify-center gap-1.5 rounded-lg border border-line bg-panel-2 text-xs font-medium text-fg transition-colors hover:border-[#3a4048] hover:bg-[#191d21] sm:h-8 sm:w-auto sm:px-2.5"
      title="Install Ultima Panel as an app"
    >
      <Download className="size-4 sm:size-3.5" />
      <span className="hidden sm:inline">Install app</span>
    </button>
  );
}
