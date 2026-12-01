/**
 * /api/session/me - Kick API'den gerçek kullanıcı profili döndürür.
 */
import { NextResponse, Headers } from "next/server";

export const runtime = "edge";
const KICK_CLIENT_ID = process.env.KICK_CLIENT_ID;
const KICK_CLIENT_SECRET = process.env.KICK_CLIENT_SECRET;

// Cache süreleri (7 gün)
const CACHE_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

export async function GET(request, { searchParams }) {
  const search = searchParams.toString();
  const cacheControlHeaders = [
    "cache-control",
    "must-revalidate"
  ].map(h => `${h}: s-maxage=${Math.floor(CACHE_DURATION_MS / 1000)}, stale-while-revalidate=${Math.floor(CACHE_DURATION_MS / 1000)}`);

  // Eğer search param varsa cache'i bypass et
  let body = "";
  if (search) {
    body = await generateFreshSessionBody();
    const headersObj = new Headers();
    cacheControlHeaders.forEach(h => headersObj.set(h, h.split(": ")[1]));
    return new NextResponse(body, {
      status: 200,
      headers: headersObj
    });
  }

  // Cache'i kullan (stale-while-revalidate ile)
  try {
    const cachedBody = await getCachedSessionBody();
    if (cachedBody) {
      const headersObj = new Headers();
      cacheControlHeaders.forEach(h => headersObj.set(h, h.split(": ")[1]));
      return new NextResponse(cachedBody, {
        status: 200,
        headers: headersObj
      });
    }
  } catch (e) {
    console.log("Cache okunamadı veya geçersiz:", e.message);
  }

  // Cache yoksa fresh data al
  return generateFreshSessionBody();
}

async function getCachedSessionBody() {
  if (!KICK_CLIENT_SECRET) {
    // Credential yoksa mock dön (geliştirme modu)
    console.log("Credential eksik, geçici mock session döndürülüyor");
    return getTempMockSession();
  }

  try {
    // Session token'ı HTTP-only cookie'den al
    const cookieHeader = new Headers({ cookie: request.headers.get("cookie") || "" });
    const sessionId = cookieHeader.get("session_id");
    
    if (!sessionId) {
      console.log("Session ID bulunamadı, fresh call yapılıyor");
      return null;
    }

    // Session token'ı doğrula (Kick API'den)
    const verifyRes = await fetch(
      `https://kick.com/api/v2/users/me`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${sessionId}`,
          Accept: "application/json"
        },
        cache: "no-store" // Her çağrı fresh, çünkü user info değişebilir (chat komutları için)
      }
    );

    if (!verifyRes.ok) {
      console.log("Kick API doğrulama başarısız:", verifyRes.status);
      return null;
    }

    const userData = await verifyRes.json();
    
    // User info'yu session data formatına çevir
    return JSON.stringify({
      token: sessionId,
      displayName: userData.data.displayName || userData.data.username,
      name: userData.data.username.split(":")[0], // Kick nicknames bazen ":username" formatında
      email: null, // Kick API'de email yok
      platform: "kick",
      userId: userData.data.id,
      avatar: userData.data.profilePicture || `https://api.vidstack.tv/avatars/default-${userData.data.username.length % 5 + 1}.png`,
      role: "viewer",
      signedIn: true,
      expiresAt: new Date(Date.now() + CACHE_DURATION_MS).toISOString(),
    });

  } catch (e) {
    console.log("Kick API çağrısı hatası:", e.message);
    return null;
  }
}

async function generateFreshSessionBody() {
  if (!KICK_CLIENT_SECRET) {
    // Credential yoksa geçici mock dön
    console.log("Credential eksik, geçici mock session döndürülüyor");
    return getTempMockSession();
  }

  const body = await getCachedSessionBody();
  if (body) return body;

  // OAuth callback'dan gelen token yoksa login sayfasına yönlendir
  console.log("Session yok, login gerektiriyor");
  return JSON.stringify({
    error: "no_session",
    message: "Kullanıcı girişi gerekli"
  });
}

function getTempMockSession() {
  return JSON.stringify({
    token: "temp_token",
    displayName: "KickUser",
    name: "kickuser",
    email: null,
    platform: "kick",
    userId: "temp-user-id",
    avatar: "https://via.placeholder.com/100.png?text=Kick+Avatar",
    role: "viewer",
    signedIn: true,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  });
}
