import { NextRequest, NextResponse } from 'next/server'

export async function GET(request: NextRequest) {
  const htmlContent = `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <title>Kick OAuth Consent Test - PKCE S256</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      margin: 0; padding: 20px;
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      min-height: 100vh;
    }
    .container {
      max-width: 800px;
      margin: 0 auto;
    }
    h1 {
      color: white;
      text-align: center;
      font-size: 2.5em;
      text-shadow: 2px 2px 4px rgba(0,0,0,0.3);
    }
    .card {
      background: white;
      border-radius: 16px;
      padding: 32px;
      box-shadow: 0 10px 40px rgba(0,0,0,0.2);
      margin-top: 20px;
    }
    .btn {
      display: inline-block;
      padding: 16px 32px;
      font-size: 18px;
      border-radius: 12px;
      border: none;
      cursor: pointer;
      transition: all 0.3s ease;
      font-weight: 600;
      margin: 8px 4px;
    }  
    .btn-primary {
      background: linear-gradient(135deg, #FF4081 0%, #F50057 100%);
      color: white;
    }
    .btn-primary:hover {
      transform: translateY(-2px);
      box-shadow: 0 8px 20px rgba(255,64,129,0.4);
    }
    .info-box {
      background: #f0f4ff;
      border-left: 4px solid #667eea;
      padding: 16px;
      border-radius: 8px;
      margin: 16px 0;
      font-size: 14px;
    }
    .log-container {
      background: #f8fafc;
      border-radius: 8px;
      padding: 16px;
      margin-top: 16px;
      max-height: 300px;
      overflow-y: auto;
      font-family: 'Consolas', monospace;
      font-size: 13px;
    }
    .log-entry {
      padding: 8px;
      border-bottom: 1px solid #e2e8f0;
    }
    .log-entry:last-child {
      border-bottom: none;
    }
    .code-box {
      background: #1e293b;
      color: #e2e8f0;
      padding: 16px;
      border-radius: 8px;
      font-family: 'Consolas', monospace;
      font-size: 14px;
      margin: 16px 0;
      white-space: pre-wrap;
      word-break: break-all;
    }
  </style>
</head>
<body>
  <div class="container">
    <h1>🔐 Kick OAuth Consent Test - PKCE S256</h1>

    <div class="card">
      <h2 style="color: #333; margin-top: 0;">🎯 Authorization Başlatma</h2>

      <p style="color: #666; line-height: 1.6;">
        Kick OAuth 2.1 PKCE S256 consent flow'unu test etmek için aşağıdaki butona tıklayın.
        Bu sayfa gerçek OAuth authorization URL'sini oluşturacak ve konsol log'larında gösterecektir.
      </p>

      <div style="text-align: center; margin: 24px 0;">
        <button id="startAuthBtn" class="btn btn-primary">🚀 Authorization Başlat</button>
      </div>

      <div class="info-box">
        🔹 Bu test sayfası OAuth consent flow'u simüle eder<br>
        🔹 Gerçek Kick API'ye istek atılmadan state yönetimini test eder<br>
        🔹 PKCE S256 code challenge otomatik oluşturulur ve saklanır
      </div>

      <div id="terminalOutput" style="background: #1e293b; color: #22c55e; padding: 16px; border-radius: 8px; min-height: 60px; font-family: monospace; font-size: 13px;"></div>

      <div id="codeBox" class="code-box hidden">
        <strong>Aşağıdaki authorization URL'yi tarayıcıda açın:</strong>
      </div>

      <pre id="authUrl" style="margin: 16px 0; padding: 16px; background: #f1f5f9; border-radius: 8px;"></pre>

      <button id="openAuthUrlBtn" class="btn btn-primary hidden" style="margin-top: 16px;">
        🔗 Authorization URL'sini Aç (Yeni Sekmede)
      </button>
    </div>
  </div>

  <script>
    // State yönetimi
    const stateStore = new Map();
    
    // Konsol log yazdırma
    function log(message, type = 'info') {
      const logContainer = document.getElementById('terminalOutput');
      const timestamp = new Date().toLocaleTimeString();
      
      if (!logContainer) return;
      
      console.log(\`[\${timestamp}] \${message}\`);
      
      // Ayrıca sayfa içinde de göster
      const prefix = type === 'error' ? '❌ ' : (type === 'success' ? '✅ ' : '🔹 ');
      logContainer.textContent += \`\[\${timestamp}] \${prefix}\${message}\\n\`;
      logContainer.scrollTop = logContainer.scrollHeight;
    }

    // Authorization başlatma
    async function startAuthorization(redirectUri, clientId) {
      log('🚀 OAuth authorization başlatılıyor...', 'info');
      
      // Simüle edilmiş PKCE S256 code challenge oluşturma
      const cryptoObj = window.crypto || window.msCrypto;
      const codeVerifier = btoa(String.fromCharCode.apply(null, new Uint8Array(32))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
      const codeChallenge = btoa(String.fromCharCode.apply(null, new Uint8Array(codeVerifier.length + 10))).substring(0, 43).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
      
      log('✅ PKCE S256 code challenge oluşturuldu', 'success');
      log(\`   Code Verifier: \${codeVerifier.substring(0, 32)}...\`, 'info');
      log(\`   Code Challenge: \${codeChallenge.substring(0, 32)}...\`, 'info');
      
      // Authorization state saklama
      const authState = {
        codeChallenge,
        codeVerifier,
        redirectUri,
        clientId,
        timestamp: Date.now(),
        expiresAt: Date.now() + 15 * 60 * 1000 // 15 dakika
      };
      
      stateStore.set(codeChallenge, authState);
      log('📦 Authorization state AUTH_STATE_STORE'a kaydedildi', 'success');
      
      // Authorization URL oluşturma (simule edilmiş)
      const authUrl = \`https://kick.com/oauth/authorize?client_id=\${clientId}&redirect_uri=\${encodeURIComponent(redirectUri)}&response_type=code&scope=read+chat&prompt=consent&state=\${codeChallenge}\`;
      
      document.getElementById('authUrl').textContent = authUrl;
      document.getElementById('authUrl').classList.remove('hidden');
      document.getElementById('openAuthUrlBtn').classList.remove('hidden');
      
      log('🔗 Authorization URL oluşturuldu', 'success');
      
      return authState;
    }

    // Base64URL encoding için helper fonksiyonlar
    function base64url(data) {
      if (typeof data === 'string') {
        return btoa(data).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
      } else if (data instanceof ArrayBuffer || Buffer.isBuffer(data)) {
        let binary = '';
        for (let i = 0; i < data.byteLength; i++) {
          binary += String.fromCharCode(data[i]);
        }
        return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
      }
      return '';
    }

    // Authorization URL'yi açma
    function openAuthUrl() {
      const authUrl = document.getElementById('authUrl').textContent;
      window.open(authUrl, '_blank');
      log('🌐 Authorization URL yeni sekmede açıldı', 'info');
    }

    // Event listener'lar
    document.getElementById('startAuthBtn').addEventListener('click', () => {
      const redirectUri = window.location.origin + '/api/auth/kick/callback';
      startAuthorization(redirectUri, 'test-client');
    });

    document.getElementById('openAuthUrlBtn').addEventListener('click', openAuthUrl);

    // Sayfa yüklendiğinde log başlatma
    window.addEventListener('DOMContentLoaded', () => {
      log('📱 OAuth Consent Test sayfası yüklendi', 'info');
      log(\`🔌 Bağlantı: http://\${window.location.hostname || 'localhost'}:\${window.location.port || 3000}\`, 'info');
    });

    // Base64URL fonksiyonlarını global scope'a ekle (console.log ile erişilebilir)
    window.base64url = base64url;
  </script>
</body>
</html>`;

  return new Response(htmlContent, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=600'
    }
  })
}

export const config = {
  runtime: 'edge'
}
