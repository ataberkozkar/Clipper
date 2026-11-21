import { handlePublished } from "../../../../../server/published.js";

export function GET(request) {
  return handlePublished(request);
}

export function POST(request) {
  return handlePublished(request);
}
