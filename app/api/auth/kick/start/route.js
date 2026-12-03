import crypto from "node:crypto";
import { URL } from "node:url";
import { AUTH_STATE_STORE, STATE_TIMEOUT_MS, saveState } from "./shared.js";

/**
 * Kick OAuth Başlangıç Endpoint'i
 * Kullanıcıyı Kick kimlik doğrulama sayfasına yönlendirir
 * 
 * Kick OAuth 2.1 spec'ine göre:
 * - State parametresi ZORUNLU (XSRF koruması)
 * - PKCE (code_challenge, code_challenge_method=S256) GEREKLİ
 */

REDIRECT_URI_BASE = "/api/auth/kick/callback";

async function generateState() {
  // Random state string oluştur - UUID veya random hex
  return crypto.randomBytes(16).toString("hex");
}

async function getCodeChallenge(codeVerifier) {
  // S256 code challenge (base64url SHA-256 hash)
  const hash = crypto.createHash("sha256").update(codeVerifier).digest();
  return Buffer.from(hash).toString("base64url");
}

async function getKickAuthUrl(clientId, codeChallenge, state) {
  // Kick OAuth başlatma URL'i oluştur
  const url = new URL("https://id.kick.com/oauth/authorize");
  
  url.searchParams.append("response_type", "code");
  url.searchParams.append("client_id", clientId);
  
  // Development için localhost workaround (Kick'in 127.0.0.1'i kabul etmesi için)
  let redirectUri;
  
  if (process.env.NODE_ENV === 'development') {
    // Workaround: 127.0.0.1 swap sorunu için "redirect" parametresi kullan
    // Kick dokümantasyonunda belirtilen workaround: https://help.kick.com/en/articles/8159966-kick-dev#h_9730e438f8
    const baseRedirect = new URL("http://127.0.0.1:3000");
    
    // Sacrificial query param ile Next.js'in 127.0.0.1 -> localhost swap sorununu çözelim
    // Bu, callback'de aynı URI'yi korumak için kritik
    const redirectUriWithWorkaround = new URL(baseRedirect);
    redirectUriWithWorkaround.searchParams.set("redirect", "127.0.0.1");
    redirectUriWithWorkaround.searchParams.set("redirect_uri", "/api/auth/kick/callback");
    
    // Gerçek redirect URI (callback endpoint)
    const actualRedirectUri = new URL(REDIRECT_URI_BASE, baseRedirect);
    
    // Kick'e gönderirken: sacrifice parametresi ile hem workaround hem doğru URI
    url.searchParams.set("redirect", "127.0.0.1"); // Sacrificial param - Next.js swap için
    url.searchParams.set("redirect_uri", actualRedirectUri.href); // Gerçek callback URL
  } else {
    const devRedirect = new URL(REDIRECT_URI_BASE, process.env.NEXT_PUBLIC_URL || "http://localhost:3000");
    redirectUri = devRedirect.href;
    
    url.searchParams.append("redirect_uri", redirectUri);
  }
  
  // PKCE required
  url.searchParams.append("code_challenge_method", "S256");
  url.searchParams.append("code_challenge", codeChallenge);
  
  // State ZORUNLU (XSRF koruması)
  url.searchParams.append("state", state);
  
  // OAuth scopes
  url.searchParams.append("scope", "stream:read stream:write user:read");
  
  return url;
}

export async function GET(request, context) {
  const searchParams = new URL(request.url).searchParams;
  
  if (searchParams.has("code")) {
    // POST istekleri callback olarak işlenecek
    return Response.redirect("/");
  }

  try {
    // Code verifier oluştur - bu state ile birlikte saklanmalı
    const codeVerifier = crypto.randomBytes(32).toString("hex");
    const state = await generateState();
    
    // Code challenge hesapla (PKCE için)
    const codeChallenge = await getCodeChallenge(codeVerifier);
    
    // Client ID al
    const clientId = process.env.KICK_CLIENT_ID || "";
    
    // Auth URL oluştur
    console.log("[Kick OAuth] State:", state);
    console.log("[Kick OAuth] Code Challenge Method: S256");
    
    const authUrl = await getKickAuthUrl(clientId, codeChallenge, state);

    // Debug log
    console.log("[Kick OAuth] Auth URL oluşturuldu");
    console.log("[Kick OAuth] Redirect URI:", authUrl.searchParams.get("redirect_uri"));
    console.log("[Kick OAuth] State:", state.substring(0, 20));
    console.log("[Kick OAuth] Code Challenge:", codeChallenge.substring(0, 30));
    
    // CRITICAL: State ve code_verifier'i in-memory store'a kaydet!
    saveState(state, codeVerifier);
    
    const now = Date.now();
    AUTH_STATE_STORE.set(state, {
      codeVerifier,
      createdAt: now,
      expiresAt: now + STATE_TIMEOUT_MS
    });
    
    console.log("[Kick OAuth] State kaydedildi:", state.substring(0, 20));
    console.log("[Kick OAuth] Store size:", AUTH_STATE_STORE.size);
    console.log(`[Kick OAuth] Redirecting to: ${authUrl.toString()}`);
    
    return Response.redirect(authUrl.toString(), 302);
  } catch (error) {
    console.error("[Kick OAuth] Başlatma hatası:", error);
    console.error("[Kick OAuth] Error details:", JSON.stringify(error));
    return Response.json(
      { 
        error: "OAuth başlatılamadı", 
        message: error.message,
        state: "state parametresi ZORUNLUDur ve PKCE gereklidir"
      },
      { status: 500 }
    );
  }
}

// Kick OAuth callback - code alırken client_id gerekiyor (kick spec gereği)
export async function POST(request, context) {
  const searchParams = new URL(request.url).searchParams;
  const clientId = request.headers.get("x-client-id") || searchParams.get("client_id");
  
  if (!clientId || !process.env.KICK_CLIENT_SECRET) {
    console.error("[Kick OAuth] POST: Client ID veya secret eksik");
    return Response.json({ error: "Client authentication required" }, { status: 401 });
  }
  
  // Kick callback body'yi oku (client_id parametresi olabilir)
  const contentType = request.headers.get("content-type") || "";
  let body;
  
  if (contentType.includes("application/json")) {
    try {
      body = await request.json();
    } catch (e) {
      console.error("[Kick OAuth] JSON parse error:", e);
      return Response.json({ error: "Invalid JSON" }, { status: 400 });
    }
  } else if (contentType.includes("application/x-www-form-urlencoded")) {
    body = Object.fromEntries(new URLSearchParams(await request.text()));
  }
  
  console.log("[Kick OAuth] POST callback:", body ? JSON.stringify(body, null, 2) : "No body");
  
  // State doğrulama ve token exchange - callback handler kullanalım
  return Response.json({ 
    error: "Bu endpoint GET için kullanılır, callback /callback endpoint'ten yönlendirilir",
    hint: "OAuth flow: GET /start -> Kick authorize -> POST /callback"
  });
}
