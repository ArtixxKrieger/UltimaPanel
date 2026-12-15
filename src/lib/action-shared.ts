import { AuthError } from "@/lib/admin";
import { UserError } from "@/lib/user-error";

export type ActionResult = {
  ok: boolean;
  message?: string;
  keys?: { key: string; preview: string }[];
  requiresTwoFactor?: boolean;
  requiresEmailVerification?: boolean;
  recoveryCodes?: string[];
  twoFactorSecret?: string;
  twoFactorUri?: string;
  twoFactorQr?: string;
  token?: string;
};

export function validOtpCode(value: unknown): string | null {
  const code = String(value ?? "").trim();
  return /^\d{6}$/.test(code) ? code : null;
}

export function errorMessage(error: unknown): string {
  if (error instanceof AuthError || error instanceof UserError) return error.message;
  console.error("[action] unexpected error", error);
  return "Something went wrong. Please try again.";
}
