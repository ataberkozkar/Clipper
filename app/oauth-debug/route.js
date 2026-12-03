import { NextResponse } from "next/server";
import crypto from "node:crypto";

/**
 * OAuth Debug Endpoint
 * OAuth flow'u manuel olarak test etmek için kullanılır
 */
export async function GET(request) {
  const searchParams = new URL(request.url).searchParams;
  
  // Code verifier ve state oluştur
  const codeVerifier = crypto.randomBytes(32).toString("hex");
  const state = crypto.randomBytes(16).toString("hex");
  
  // SHA-256 hash ile code challenge oluştur
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest();
  
  // Client ID al
  const clientId = process.env.KICK_CLIENT_ID || "";
  
  // OAuth URL oluştur
  const url = new URL("https://id.kick.com/oauth/authorize");
  url.searchParams.append("response_type", "code");
  url.searchParams.append("client_id", clientId);
  
  // Development için redirect URI
  const hostname = new URL(url.href).hostname;
  let redirectUri;
  
  if (process.env.NODE_ENV === 'development' && hostname.includes('localhost')) {
    const devRedirect = new URL("/api/auth/kick/callback", `http://127.0.0.1:3000`);
    redirectUri = devRedirect.href;
  } else {
    const devRedirect = new URL("/api/auth/kick/callback", process.env.NEXT_PUBLIC_URL || "http://localhost:3000");
    redirectUri = devRedirect.href;
  }
  
  url.searchParams.append("redirect_uri", redirectUri);
  url.searchParams.append("code_challenge_method", "S256");
  url.searchParams.append("code_challenge", Buffer.from(codeChallenge).toString("base64url"));
  url.searchParams.append("state", state);
  url.searchParams.append("scope", "stream:read stream:write user:read");
  
  // Debug info'yu JSON olarak döndür
  const debugInfo = {
    authUrl: url.toString(),
    codeVerifier,
    codeChallenge: Buffer.from(codeChallenge).toString("base64url"),
    state,
    clientId,
    redirectUri,
    config: {
      KICK_CLIENT_ID: process.env.KICK_CLIENT_ID ? "✓ Set" : "✗ Not set",
      NEXT_PUBLIC_URL: process.env.NEXT_PUBLIC_URL || "Not set",
      NODE_ENV: process.env.NODE_ENV
    }
  };
  
  // HTML response ile debug UI göster
  return new Response(`<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <title>Kick OAuth Debug</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 900px; margin: 2rem auto; padding: 1rem; background: #fafafa; }
    h1 { color: #333; border-bottom: 2px solid #ddd; padding-bottom: 0.5rem; }
    .card { background: white; padding: 1.5rem; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); margin: 1rem 0; }
    .success { border-left: 4px solid #22c55e; }
    .warning { border-left: 4px solid #f59e0b; }
    .error { border-left: 4px solid #ef4444; }
    pre { background: #1a1a1a; color: #0f0; padding: 1rem; border-radius: 4px; overflow-x: auto; font-size: 0.85rem; line-height: 1.4; max-height: 400px; }
    .status { background: #f0f9ff; padding: 1rem; border-radius: 6px; margin: 1rem 0; }
    button { background: #22c55e; color: white; border: none; padding: 0.875rem 1.5rem; font-size: 1rem; border-radius: 6px; cursor: pointer; margin-right: 0.75rem; transition: background 0.2s; }
    button:hover { background: #16a34a; }
    .code-block { background: #1e1e1e; color: #d4d4d4; padding: 1rem; border-radius: 6px; overflow-x: auto; font-family: monospace; font-size: 0.9rem; line-height: 1.5; }
    .label { font-weight: 600; color: #333; display: block; margin-bottom: 0.25rem; }
  </style>
</head>
<body>
  <h1>Kick OAuth Debug Dashboard</h1>
  
  <div class="card success">
    <strong>🎯 OAuth Akışı Başlat</strong>
    <p>Bu endpoint, Kick'in resmi OAuth 2.1 flow'unu kullanarak yetkilendirme sayfasına yönlendirecektir.</p>
    
    <div class="status">
      <strong>Ayarlar:</strong><br>
      Client ID: ${debugInfo.clientId}<br>
      Redirect URI: ${debugInfo.redirectUri}<br>
      State: ${debugInfo.state}<br>
      Code Challenge Method: S256 (PKCE)<br>
    </div>
    
    <button onclick="window.location.href='${encodeURIComponent(debugInfo.authUrl)}'">
      🚀 Kick OAuth Akışını Başlat
    </button>
  </div>
  
  <div class="card warning">
    <strong>⚙️ Debug Bilgileri</strong>
    
    <div class="label">OAuth Authorization URL:</div>
    <pre>${debugInfo.authUrl.replace(/"/g, "&quot;")}</pre>
    
    <div class="label">Token Endpoint (Callback sonrası kullanılacak):</div>
    <pre>https://id.kick.com/oauth/token</pre>
  </div>
  
  <div class="card">
    <strong>🔐 PKCE Parametreleri</strong>
    
    <div class="label">Code Verifier:</div>
    <pre class="code-block">${debugInfo.codeVerifier.replace(/"/g, "&quot;")}</pre>
    
    <div class="label">Code Challenge (SHA-256):</div>
    <pre class="code-block">${Buffer.from(debugInfo.codeChallenge).toString("base64url").replace(/"/g, "&quot;")}</pre>
  </div>
  
  <div class="card">
    <strong>📋 Next.js Konfigürasyonu</strong>
    <pre>${JSON.stringify(debugInfo.config, null, 2).replace(/"/g, "&quot;")}</pre>
  </div>
  
  <div class="card warning">
    <strong>⚠️ Önemli Notlar:</strong>
    <ul>
      <li><strong>State</strong> parametresi XSRF koruması için ZORUNLUDur</li>
      <li><strong>PKCE (S256)</strong> güvenlik için GEREKLİDIR</li>
      <li><strong>Response Type:</strong> "code" (Authorization Code Flow)</li>
      <li>Callback URL: ${debugInfo.redirectUri}</li>
    </ul>
  </div>
  
  <script>
    console.log("=== Kick OAuth Debug Init ===");
    console.log("Client ID:", "${debugInfo.clientId}");
    console.log("Redirect URI:", "${debugInfo.redirectUri}");
    console.log("Auth URL:", "${debugInfo.authUrl}");
    console.log("");
    console.log("State (XSRF koruması):", "${debugInfo.state}");
    console.log("Code Challenge Method: S256 (PKCE)");
    console.log("Token Endpoint: https://id.kick.com/oauth/token");
  </script>
</body>
</html>`, { status: 200 });
}
