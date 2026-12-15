import { getApplicationApiDocs, handleApplicationRequest } from "@/lib/application-api";
import { enforcePublicApiRateLimit, findWorkspaceByPublicId, invalidProjectResponse, optionsResponse } from "@/lib/license-api";

type RouteParams = { params: Promise<{ projectId: string; applicationSlug: string }> };

export function OPTIONS() {
  return optionsResponse();
}

export async function GET(request: Request, { params }: RouteParams) {
  const limited = await enforcePublicApiRateLimit(request, "application-docs");
  if (limited) return limited;
  const { projectId, applicationSlug } = await params;
  return getApplicationApiDocs(request, projectId, applicationSlug);
}

export async function POST(request: Request, { params }: RouteParams) {
  const limited = await enforcePublicApiRateLimit(request, "application-heartbeat");
  if (limited) return limited;
  const { projectId, applicationSlug } = await params;
  const workspace = await findWorkspaceByPublicId(projectId);
  if (!workspace) return invalidProjectResponse();
  return handleApplicationRequest(request, workspace.id, applicationSlug, "heartbeat");
}
