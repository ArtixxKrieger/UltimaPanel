import { AuthError } from "@/lib/admin";

export type ActionResult = {
  ok: boolean;
  message?: string;
  keys?: { key: string; preview: string }[];
  requiresTwoFactor?: boolean;
  twoFactorSecret?: string;
  twoFactorUri?: string;
  twoFactorQr?: string;
};

export function validOtpCode(value: unknown): string | null {
  const code = String(value ?? "").trim();
  return /^\d{6}$/.test(code) ? code : null;
}

export function errorMessage(error: unknown): string {
  if (error instanceof AuthError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}
