import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { dbRead } from "@/lib/db";
import { products } from "@/lib/db/schema";
import { applicationDocsResponse, handleApplicationRequest } from "@/lib/application-api";
import {
  enforcePublicApiRateLimit,
  findWorkspaceByPublicId,
  invalidProjectResponse,
  LICENSE_API_CORS,
  optionsResponse,
} from "@/lib/license-api";

type RouteParams = { params: Promise<{ projectId: string; productSlug: string }> };

export function OPTIONS() {
  return optionsResponse();
}

export async function GET(request: Request, { params }: RouteParams) {
  const limited = await enforcePublicApiRateLimit(request, "product-validate-docs");
  if (limited) return limited;
  const { projectId, productSlug } = await params;
  const workspace = await findWorkspaceByPublicId(projectId);
  if (!workspace) return invalidProjectResponse();

  const product = await dbRead.query.products.findFirst({
    where: and(eq(products.workspaceId, workspace.id), eq(products.slug, productSlug)),
  });
  if (!product) {
    return NextResponse.json(
      { valid: false, code: "invalid_product", message: "This product endpoint was not found." },
      { status: 404, headers: { ...LICENSE_API_CORS, "cache-control": "no-store" } },
    );
  }

  const endpointBase = `/api/v1/projects/${projectId}/products/${encodeURIComponent(productSlug)}`;
  return applicationDocsResponse(
    new URL(`${endpointBase}/validate`, request.url).toString(),
    new URL(`${endpointBase}/heartbeat`, request.url).toString(),
    product,
  );
}

export async function POST(request: Request, { params }: RouteParams) {
  const limited = await enforcePublicApiRateLimit(request, "product-validate");
  if (limited) return limited;
  const { projectId, productSlug } = await params;
  const workspace = await findWorkspaceByPublicId(projectId);
  if (!workspace) return invalidProjectResponse();
  return handleApplicationRequest(request, workspace.id, productSlug, "validate");
}
