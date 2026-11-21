import { atPath } from "../../server/host-route.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request, context) {
  return atPath("/kick/webhook")(request, context);
}

export async function POST(request, context) {
  return atPath("/kick/webhook")(request, context);
}
