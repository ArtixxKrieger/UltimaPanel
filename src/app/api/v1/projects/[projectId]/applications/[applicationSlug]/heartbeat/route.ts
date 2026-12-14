import { getApplicationApiDocs, handleApplicationRequest } from "@/lib/application-api";
import { findWorkspaceByPublicId, invalidProjectResponse, optionsResponse } from "@/lib/license-api";

type RouteParams = { params: Promise<{ projectId: string; applicationSlug: string }> };

export function OPTIONS() {
  return optionsResponse();
}

export async function GET(request: Request, { params }: RouteParams) {
  const { projectId, applicationSlug } = await params;
  return getApplicationApiDocs(request, projectId, applicationSlug);
}

export async function POST(request: Request, { params }: RouteParams) {
  const { projectId, applicationSlug } = await params;
  const workspace = await findWorkspaceByPublicId(projectId);
  if (!workspace) return invalidProjectResponse();
  return handleApplicationRequest(request, workspace.id, applicationSlug, "heartbeat");
}
