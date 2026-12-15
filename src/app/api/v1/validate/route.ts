import { DEFAULT_WORKSPACE_ID } from "@/lib/db/schema";
import { docsResponse, enforcePublicApiRateLimit, optionsResponse, validateRequest } from "@/lib/license-api";

export function OPTIONS() {
  return optionsResponse();
}

export async function GET(request: Request) {
  const limited = await enforcePublicApiRateLimit(request, "validate-docs");
  if (limited) return limited;
  return docsResponse(new URL("/api/v1/validate", request.url).toString());
}

export async function POST(request: Request) {
  const limited = await enforcePublicApiRateLimit(request, "validate-legacy");
  if (limited) return limited;
  return validateRequest(request, DEFAULT_WORKSPACE_ID);
}
