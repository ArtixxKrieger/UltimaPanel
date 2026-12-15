import { createHash, randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret } from "@/lib/keys";

export function generateAutomationToken(): string {
  return randomBytes(32).toString("hex");
}

export function hashAutomationToken(token: string): string {
  return createHash("sha256").update(token.trim().toLowerCase()).digest("hex");
}

export function isAutomationTokenFormat(token: string): boolean {
  return /^[a-f0-9]{64}$/i.test(token);
}

export function encryptAutomationToken(token: string): string {
  return encryptSecret(token);
}

export function decryptAutomationToken(cipher: string): string {
  return decryptSecret(cipher);
}

export function automationTokenPreview(token: string): string {
  return `${token.slice(0, 8)}…${token.slice(-4)}`;
}
