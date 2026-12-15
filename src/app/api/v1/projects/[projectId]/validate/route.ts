import { docsResponse, enforcePublicApiRateLimit, findWorkspaceByPublicId, invalidProjectResponse, optionsResponse, validateRequest } from "@/lib/license-api";

type RouteParams = { params: Promise<{ projectId: string }> };

export function OPTIONS() {
  return optionsResponse();
}

export async function GET(request: Request, { params }: RouteParams) {
  const limited = await enforcePublicApiRateLimit(request, "project-validate-docs");
  if (limited) return limited;
  const { projectId } = await params;
  const workspace = await findWorkspaceByPublicId(projectId);
  if (!workspace) return invalidProjectResponse();
  return docsResponse(new URL(`/api/v1/projects/${projectId}/validate`, request.url).toString());
}

export async function POST(request: Request, { params }: RouteParams) {
  const limited = await enforcePublicApiRateLimit(request, "project-validate");
  if (limited) return limited;
  const { projectId } = await params;
  const workspace = await findWorkspaceByPublicId(projectId);
  if (!workspace) return invalidProjectResponse();
  return validateRequest(request, workspace.id);
}
