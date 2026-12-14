import { kuroConnectGet, kuroConnectOptions, kuroConnectPost } from "@/lib/kuro-connect-api";

type RouteParams = { params: Promise<{ projectId: string; productSlug: string }> };

export function OPTIONS() {
  return kuroConnectOptions();
}

export async function GET(request: Request, { params }: RouteParams) {
  const { projectId, productSlug } = await params;
  return kuroConnectGet(request, projectId, productSlug);
}

export async function POST(request: Request, { params }: RouteParams) {
  const { projectId, productSlug } = await params;
  return kuroConnectPost(request, projectId, productSlug);
}
