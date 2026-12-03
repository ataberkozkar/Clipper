import { createKickTokenExchange } from "../../../../../server/oauth/kick.js";
import { handlePublished } from "../../../../../server/published.js";
import { AUTH_STATE_STORE, cleanupExpiredStates as cleanupExpired } from "../shared.js";

const REDIRECT_URI = new URL("/api/auth/kick/callback", process.env.NEXT_PUBLIC_URL).href;
const CLIENT_ID = process.env.KICK_CLIENT_ID || "";
const KICK_JWT_AUDIENCE = "kick.com";

/**
 * Kick OAuth Callback Endpoint'i
 * Kick'ten dönen auth code'u alıp, token exchange ile access token alır
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function cleanupExpiredCallback() {
  // Süresi dolmuş state'leri temizle (örn. 1 saat önceki state'ler)
  await cleanupExpired();
}

export async function GET(request, context) {
  // Her istekte süresi dolmuş state'leri temizle
  await cleanupExpiredCallback();

  const searchParams = new URL(request.url).searchParams;
  
  if (!searchParams.has("code") || !searchParams.has("state")) {
    // Geçersiz callback isteği - hata dön
    return Response.json(
      { error: "Geçersiz OAuth callback isteği", message: "code ve state parametreleri gerekli" },
      { status: 400 }
    );
  }

  try {
    const code = searchParams.get("code");
    const incomingState = searchParams.get("state");

    console.log("[Kick OAuth] Callback alındı, state:", incomingState);

    // State doğrulaması - start endpoint'de oluşturulan state ile aynı olmalı
    const storedData = AUTH_STATE_STORE.get(incomingState);
    
    if (!storedData) {
      console.error("[Kick OAuth] State bulunamadı:", incomingState);
      console.error("[Kick OAuth] Store size:", AUTH_STATE_STORE.size);
      console.error("[Kick OAuth] Tüm store entryleri:");
      for (const [s, v] of AUTH_STATE_STORE.entries()) {
        console.log(`[Kick OAuth]   Store key: ${s.substring(0, 10)}..., expiresAt: ${v.expiresAt}`);
      }
      return Response.json(
        { error: "State doğrulaması başarısız", message: "Kullanılmış veya süresi dolmuş state" },
        { status: 400 }
      );
    }

    // Süresi dolmuş state'yi temizle
    if (storedData.expiresAt < Date.now()) {
      console.error("[Kick OAuth] State süresi dolmuş:", incomingState);
      AUTH_STATE_STORE.delete(incomingState);
      return Response.json(
        { error: "State süresi dolmuş", message: "OAuth flow zaman aşımına uğradı" },
        { status: 400 }
      );
    }

    // State'yi cache'ten sil (kullanıldı)
    AUTH_STATE_STORE.delete(incomingState);
    
    const codeVerifier = storedData.codeVerifier;

    console.log("[Kick OAuth] State doğrulandı:", incomingState);
    console.log("[Kick OAuth] Code verifier bulundu:", codeVerifier.substring(0, 20) + "...");
    console.log(`[Kick OAuth] Store size callback'de: ${AUTH_STATE_STORE.size}`);

    // Token exchange işlemi - PKCE (code_verifier) ve state parametreleri ile
    const oauthResult = await createKickTokenExchange(code, codeVerifier, incomingState);

    console.log("[Kick OAuth] Token exchange başarılı:", { 
      hasAccessToken: !!oauthResult.access_token,
      hasUser: !!oauthResult.user 
    });

    return Response.json({
      user: oauthResult.user,
      accessToken: oauthResult.access_token,
      tokenExpiresAt: new Date(Date.now() + oauthResult.expires_in * 1000).toISOString(),
      redirectUrl: REDIRECT_URI,
      message: "Kick OAuth başlatıldı ve erişim token alındı"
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
