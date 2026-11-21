import { handlePublished } from "../../../../../server/published.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request, context) {
  return handlePublished(request, context);
}

export function POST(request, context) {
  return handlePublished(request, context);
}
