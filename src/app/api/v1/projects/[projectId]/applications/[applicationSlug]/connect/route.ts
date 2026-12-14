import { kuroConnectGet, kuroConnectOptions, kuroConnectPost } from "@/lib/kuro-connect-api";

type RouteParams = { params: Promise<{ projectId: string; applicationSlug: string }> };

export function OPTIONS() {
  return kuroConnectOptions();
}

export async function GET(request: Request, { params }: RouteParams) {
  const { projectId, applicationSlug } = await params;
  return kuroConnectGet(request, projectId, applicationSlug, "applications");
}

export async function POST(request: Request, { params }: RouteParams) {
  const { projectId, applicationSlug } = await params;
  return kuroConnectPost(request, projectId, applicationSlug);
}
