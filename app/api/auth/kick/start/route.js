import crypto from "node:crypto";
import { URL } from "node:url";
import { createKickTokenExchange } from "../../../../../server/oauth/kick.js";

const REDIRECT_URI = new URL("/api/auth/kick/callback", process.env.NEXT_PUBLIC_URL).href;
const STATE_SECRET = "kick-oauth-state-secret";

/**
 * Kick OAuth Başlangıç Endpoint'i
 * Kullanıcıyı Kick kimlik doğrulama sayfasına yönlendirir
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function generateState() {
  return crypto.randomBytes(16).toString("hex");
}

async function getKickAuthUrl(state) {
  // Kick OAuth başlatma URL'i oluştur
  // https://kick.com/oauth/authorize?client_id=CLIENT_ID&redirect_uri=URI&response_type=code&state=STATE
  const url = new URL("https://kick.com/oauth/authorize");
  url.searchParams.append("client_id", process.env.KICK_CLIENT_ID);
  url.searchParams.append("redirect_uri", REDIRECT_URI);
  url.searchParams.append("response_type", "code");
  url.searchParams.append("state", state);
  return url;
}

export async function GET(request, context) {
  const searchParams = new URL(request.url).searchParams;
  
  if (searchParams.has("code")) {
    // POST istekleri callback olarak işlenecek, ancak burada hata olması mümkün
    // OAuth başlatma linkine yönlendir
    return Response.redirect("/");
  }

  try {
    const state = await generateState();
    const authUrl = await getKickAuthUrl(state);

    // State'yi ve URL'i kullanıcıya döndür
    console.log("[Kick OAuth] Auth URL oluşturuldu:", authUrl);
    
    // Kullanıcıyı Kick OAuth sayfasına yönlendir
    return Response.redirect(authUrl);
  } catch (error) {
    console.error("[Kick OAuth] Başlatma hatası:", error);
    return Response.json(
      { error: "OAuth başlatılamadı", message: error.message },
      { status: 500 }
    );
  }
}

export async function POST(request, context) {
  return handlePublished(request, context);
}
