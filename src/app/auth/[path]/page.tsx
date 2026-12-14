import { notFound } from "next/navigation";
import { AuthForm } from "@/components/auth-form";

const VALID = new Set(["sign-in", "sign-up"]);

export default async function AuthPage({ params }: { params: Promise<{ path: string }> }) {
  const { path } = await params;
  if (!VALID.has(path)) notFound();
  return <AuthForm mode={path === "sign-up" ? "sign-up" : "sign-in"} />;
}
