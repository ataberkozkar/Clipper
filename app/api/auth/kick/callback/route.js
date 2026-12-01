import { createKickTokenExchange } from "../../../../../server/oauth/kick.js";
import { handlePublished } from "../../../../../server/published.js";

const REDIRECT_URI = new URL("/api/auth/kick/callback", process.env.NEXT_PUBLIC_URL).href;
const CLIENT_ID = process.env.KICK_CLIENT_ID || "";
const KICK_JWT_AUDIENCE = "kick.com";

/**
 * Kick OAuth Callback Endpoint'i
 * Kick'ten dönen auth code'u alıp, token exchange ile access token alır
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request, context) {
  const searchParams = new URL(request.url).searchParams;
  
  if (!searchParams.has("code") || !searchParams.has("state")) {
    // Geçersiz callback isteği - hata dön
    return Response.json(
      { error: "Geçersiz OAuth callback isteği" },
      { status: 400 }
    );
  }

  try {
    const code = searchParams.get("code");
    const state = searchParams.get("state");

    console.log("[Kick OAuth] Callback alindi, state:", state);

    // Token exchange işlemi
    const oauthResult = await createKickTokenExchange(code);

    console.log("[Kick OAuth] Token exchange başarılı:", oauthResult);

    return Response.json({
      user: oauthResult.user,
      accessToken: oauthResult.access_token,
      tokenExpiresAt: new Date(Date.now() + oauthResult.expires_in * 1000).toISOString(),
      redirectUrl: REDIRECT_URI,
      message: "Kick OAuth başlatıldı ve erişim token alındı",
      code: code
    });

  } catch (error) {
    console.error("[Kick OAuth] Callback hatası:", error);
    return Response.json(
      { error: "Callback işleme hatası", message: error.message },
      { status: 500 }
    );
  }
}

export async function POST(request, context) {
  // POST için sadece handler kullan (şimdilik GET yeterli)
  return handlePublished(request, context);
}
