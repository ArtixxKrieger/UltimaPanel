import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { products } from "@/lib/db/schema";
import {
  docsResponse,
  findWorkspaceByPublicId,
  invalidProjectResponse,
  LICENSE_API_CORS,
  optionsResponse,
  validateRequest,
} from "@/lib/license-api";

type RouteParams = { params: Promise<{ projectId: string; productSlug: string }> };

export function OPTIONS() {
  return optionsResponse();
}

export async function GET(request: Request, { params }: RouteParams) {
  const { projectId, productSlug } = await params;
  const workspace = await findWorkspaceByPublicId(projectId);
  if (!workspace) return invalidProjectResponse();

  const product = await db.query.products.findFirst({
    where: and(eq(products.workspaceId, workspace.id), eq(products.slug, productSlug)),
    columns: { id: true },
  });
  if (!product) {
    return NextResponse.json(
      { valid: false, code: "invalid_product", message: "This product endpoint was not found." },
      { status: 404, headers: { ...LICENSE_API_CORS, "cache-control": "no-store" } },
    );
  }

  const endpoint = new URL(
    `/api/v1/projects/${projectId}/products/${encodeURIComponent(productSlug)}/validate`,
    request.url,
  ).toString();
  return docsResponse(endpoint, productSlug);
}

export async function POST(request: Request, { params }: RouteParams) {
  const { projectId, productSlug } = await params;
  const workspace = await findWorkspaceByPublicId(projectId);
  if (!workspace) return invalidProjectResponse();
  return validateRequest(request, workspace.id, productSlug);
}
