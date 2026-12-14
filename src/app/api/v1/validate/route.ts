import { DEFAULT_WORKSPACE_ID } from "@/lib/db/schema";
import { docsResponse, optionsResponse, validateRequest } from "@/lib/license-api";

export function OPTIONS() {
  return optionsResponse();
}

export async function GET(request: Request) {
  return docsResponse(new URL("/api/v1/validate", request.url).toString());
}

export async function POST(request: Request) {
  return validateRequest(request, DEFAULT_WORKSPACE_ID);
}
