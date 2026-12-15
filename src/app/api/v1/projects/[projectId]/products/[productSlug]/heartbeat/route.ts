import { getApplicationApiDocs, handleApplicationRequest } from "@/lib/application-api";
import { enforcePublicApiRateLimit, findWorkspaceByPublicId, invalidProjectResponse, optionsResponse } from "@/lib/license-api";

type RouteParams = { params: Promise<{ projectId: string; productSlug: string }> };

export function OPTIONS() {
  return optionsResponse();
}

export async function GET(request: Request, { params }: RouteParams) {
  const limited = await enforcePublicApiRateLimit(request, "product-heartbeat-docs");
  if (limited) return limited;
  const { projectId, productSlug } = await params;
  return getApplicationApiDocs(request, projectId, productSlug, "products");
}

export async function POST(request: Request, { params }: RouteParams) {
  const limited = await enforcePublicApiRateLimit(request, "product-heartbeat");
  if (limited) return limited;
  const { projectId, productSlug } = await params;
  const workspace = await findWorkspaceByPublicId(projectId);
  if (!workspace) return invalidProjectResponse();
  return handleApplicationRequest(request, workspace.id, productSlug, "heartbeat");
}
