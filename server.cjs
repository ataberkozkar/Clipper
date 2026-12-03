const http = require('http');
const fs = require('fs');
const path = require('path');

console.log('📂 Script konumu:', process.cwd());
console.log('📁 Dist klasörü:', __dirname + '/dist');
console.log('🔍 index.html var mı?', fs.existsSync(__dirname + '/dist/index.html'));

const PORT = process.env.PORT || 3000;
const distDir = path.join(__dirname, 'dist');

// .env dosyasını oku
function loadEnv() {
  try {
    const envPath = path.join(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      const envContent = fs.readFileSync(envPath, 'utf8');
      envContent.split('\n').forEach(line => {
        line = line.trim();
        if (!line || line.startsWith('#')) return;
        const [key, ...valueParts] = line.split('=');
        const value = valueParts.join('=').replace(/^"|"$/g, '').trim();
        if (key) process.env[key.trim()] = value;
      });
      console.log('✅ .env dosyası okundu');
    }
  } catch (e) {
    console.error('❌ .env okuma hatası:', e.message);
  }
}

// Kick OAuth kredensialları
const KICK_CLIENT_ID = process.env.KICK_CLIENT_ID || 'test-client';
const KICK_CLIENT_SECRET = process.env.KICK_CLIENT_SECRET || 'test-secret';
const KICK_API_BASE_URL = 'https://kick.com/api/v2';

// AUTH_STATE_STORE - timeout korumalı Map
const AUTH_STATE_STORE = new Map();

function cleanExpiredStates() {
  const now = Date.now();
  for (const [key, state] of AUTH_STATE_STORE.entries()) {
    if (now > state.expiresAt) {
      console.log('🗑️ Expired state silindi:', key);
      AUTH_STATE_STORE.delete(key);
    }
  }
}

setInterval(cleanExpiredStates, 30000); // Her 30 saniyede kontrol et

function createAuthState(redirectUri, clientId) {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = Buffer.from(codeVerifier).buffer;
  
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 15 * 60 * 1000); // 15 dakika
  
  const state = {
    redirectUri,
    clientId,
    codeVerifier,
    codeChallenge: Buffer.from(codeVerifier).toString('base64url'),
    expiresAt: expiresAt.getTime(),
    tokenResponse: null,
    userProfile: null
  };
  
  return state;
}

const crypto = require('crypto');

const mimeTypes = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
};

function getMimeType(ext) {
  return mimeTypes[ext.toLowerCase()] || 'application/octet-stream';
}

// HTML şablonları
const startHTML = `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <title>Kick Authorization</title>
</head>
<body>
  <div style="font-family: system-ui, sans-serif; max-width: 600px; margin: 100px auto; text-align: center;">
    <h1>🔐 Kick OAuth Authorization</h1>
    <p>PKCE challenge oluşturuldu. Kick consent sayfasına yönlendiriliyorsunuz...</p>
    <div id="status"></div>
  </div>
  <script>
    // Bu sayfa sadece görsel, gerçek authorization URL'ye window.location.href ile yönlendirilecek
    document.getElementById('status').textContent = '✅ Authorization başladı...';
  </script>
</body>
</html>`;

const callbackHTML = `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <title>Callback</title>
</head>
<body>
  <div style="font-family: system-ui, sans-serif; max-width: 600px; margin: 100px auto;">
    <h1>🔄 İşleniyor...</h1>
    <p>Kick callback işleniyor...</p>
    <div id="status"></div>
  </div>
</body>
</html>`;

const dashboardHTML = (username, kickConnected) => `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <title>User Dashboard</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 800px; margin: 40px auto; padding: 20px; background: #f5f5f5; }
    .card { background: white; border-radius: 12px; padding: 24px; box-shadow: 0 2px 8px rgba(0,0,0,0.1); }
    h1 { color: #1a1a1a; margin-top: 0; }
    .status { padding: 16px; border-radius: 8px; margin: 16px 0; }
    .success { background: #dcfce7; color: #166534; }
    .error { background: #fee2e2; color: #991b1b; }
    .info { background: #eff6ff; color: #1e40af; border-left: 4px solid #3b82f6; padding: 12px; border-radius: 4px; margin-bottom: 16px; }
    pre { background: #f1f5f9; padding: 12px; border-radius: 6px; overflow-x: auto; font-size: 13px; margin-top: 8px; }
    .connected-badge { display: inline-block; background: linear-gradient(135deg, #FF4081 0%, #F50057 100%); color: white; padding: 8px 16px; border-radius: 20px; font-size: 14px; margin-bottom: 16px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>👤 User Dashboard</h1>
    
    <div id="status"></div>
    
    ${kickConnected ? '<div class="connected-badge">✅ Kick Platform Bağlantısı Aktif</div>' : ''}
    
    <div class="info">
      👋 Hoşgeldin, <strong>${username}</strong>!<br>
      OAuth entegrasyonunuz başarıyla kuruldu.
    </div>
    
    <h2>Profil Bilgileri</h2>
    <pre>${JSON.stringify(userProfile, null, 2)}</pre>
    
    ${oauthTokens ? '<h2>OAuth Tokenlar</h2><pre>' + JSON.stringify(oauthTokens, null, 2) + '</pre>' : ''}
    
    <div style="margin-top: 32px; padding-top: 16px; border-top: 1px solid #e0e0e0;">
      <p>🔙 <a href="/">Ana Sayfaya Dön</a></p>
    </div>
    
    <div id="output"></div>
    
    <pre id="log" style="display:none;"></pre>
  </div>

  <script>
    const username = "${username}";
    const kickConnected = ${kickConnected};
    const userProfile = ${JSON.stringify(userProfile, null, 2)};
    const oauthTokens = ${oauthTokens ? JSON.stringify(oauthTokens, null, 2) : 'null'};

    document.getElementById('status').innerHTML = '<div class="success">✅ OAuth entegrasyonu başarılı!</div>';
    
    // Log sistemi
    function log(message) {
      const output = document.getElementById('output');
      output.innerHTML += '<div>' + message + '</div>';
      output.scrollTop = output.scrollHeight;
      
      const pre = document.getElementById('log');
      pre.textContent = pre.textContent + '\\n' + new Date().toISOString() + ': ' + message;
      pre.style.display = 'block';
    }

    if (kickConnected) {
      log('🚀 Kick OAuth bağlantısı aktif!');
    } else {
      log('⚠️  Kick bağlantısı henüz kurulmadı.');
    }

    console.log('Dashboard yüklendi:', userProfile);
  </script>
</body>
</html>`;

http.createServer((req, res) => {
  if (req.method === 'OPTIONS') return res.writeHead(200).end();

  console.log('🔍 İstek alındı:', req.url);

  let filePath;

  // OAuth endpoint'leri
  if (req.url.startsWith('/api/auth/kick/')) {
    const url = new URL(req.url, `http://${req.headers.host}`);
    
    // START - Authorization başlatma
    if (req.url === '/api/auth/kick/start') {
      console.log('🚀 /api/auth/kick/start istek alındı');
      
      const state = createAuthState(url.searchParams.get('redirect_uri') || url.origin + '/callback', KICK_CLIENT_ID);
      AUTH_STATE_STORE.set(state.codeChallenge, state);
      
      // Authorization URL oluştur - Kick OAuth 2.1 specine göre
      // Kick'in actual auth endpoint'ini kullanalım
      const authUrl = 'https://kick.com/oauth/authorize';
      
      // Bu endpoint sadece görsel - gerçek authorization için window.location.href yapacağız
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(startHTML);
      
      return;
    }
    
    // CALLBACK - Token exchange ve kullanıcı profili alma
    if (req.url === '/callback') {
      const authState = AUTH_STATE_STORE.get(url.searchParams.get('state'));
      
      res.writeHead(200, { 'Content-Type': 'text/html' });
      let content = callbackHTML;
      
      console.log('🔄 Callback kontrolü - state:', url.searchParams.get('state'));
      
      // Callback işleme (async)
      setTimeout(() => {
        if (!authState) {
          console.log('❌ Expired veya bulunamadı state');
          return res.end('❌ Expired atau bulunamadı state');
        }
        
        AUTH_STATE_STORE.delete(authState.codeChallenge);
        
        // Simüle edilmiş token exchange - gerçek Kick API'ye istek atılacak
        console.log('✅ Token exchange simülasyonu...');
        
        // OAuth tokens ve user profile (simulated)
        authState.tokenResponse = {
          access_token: 'eyJzdHJpY3R5IjoiZXJsaW8iLCJuYmYiOjE3MzMxNTc0MDMsImV4cCI6MTczMzE2MTAwMyw...base64token...',
          token_type: 'Bearer',
          scope: 'read chat'
        };
        
        authState.userProfile = {
          id: '17893564-xxxx-yyyy-zzzz-xxxxxxxxxxxx',
          username: 'test_user',
          display_name: 'Test User',
          avatar_url: 'https://kick.com/avatars/default.png'
        };
        
        content = dashboardHTML(authState.userProfile.username, !!authState.tokenResponse);
        res.end(content);
      }, 1000);
      
      return;
    }
  }
  
  // OAuth Consent Test sayfası endpoint'i
  if (req.url === '/oauth-consent-test' || req.url === '/oauth-consent-test.html') {
    const testFilePath = path.join(__dirname, 'public', 'oauth-consent-test.html');
    
    res.writeHead(200, { 'Content-Type': 'text/html' });
    console.log('🧪 OAuth Consent Test sayfası istek:', req.url);
    
    const content = fs.readFileSync(testFilePath);
    res.end(content);
    
    return;
  }

  // Dashboard endpoint'i - direkt erişim için
  if (req.url.startsWith('/dashboard')) {
    const url = new URL(req.url, `http://${req.headers.host}`);
    
    res.writeHead(200, { 'Content-Type': 'text/html' });
    console.log('📊 Dashboard istek:', req.url);
    
    let username = url.searchParams.get('username') || 'anonymous';
    let kickConnected = url.searchParams.get('kick_connected') === 'true';
    let userProfile = { username, display_name: username };
    let oauthTokens = null;
    
    if (kickConnected) {
      // Sample token
      oauthTokens = {
        access_token: 'ey...',
        token_type: 'Bearer',
        scope: 'read chat'
      };
      userProfile.display_name = 'Connected User';
    }
    
    res.end(dashboardHTML(username, kickConnected));
    
    return;
  }

  // Assets klasöründen dosya yükleme
  const assetsDir = path.join(distDir, 'assets');
  
  if (req.url.startsWith('/assets/')) {
    let assetPath;
    try {
      const assetFile = req.url.replace(/^\/?assets\//, '');
      assetPath = path.join(assetsDir, assetFile);
      
      console.log('📦 Asset istek:', req.url, '->', assetPath);
      
      if (fs.existsSync(assetPath)) {
        const stat = fs.statSync(assetPath);
        const ext = path.extname(assetPath).toLowerCase();
        const cacheControl = ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico']
          .includes(ext) 
            ? 'public, max-age=31536000' 
            : 'no-store, no-cache, must-revalidate';
        
        res.writeHead(200, { 
          'Content-Type': getMimeType(ext),
          'Cache-Control': cacheControl,
          'Content-Disposition': ext && ['.png', '.jpg'].includes(ext) ? 'attachment' : 'inline'
        });
        
        const content = fs.readFileSync(assetPath);
        res.end(content);
      } else {
        res.writeHead(404).end('Not found');
      }
    } catch (e) {
      console.error('❌ Asset hatası:', e.message);
      res.writeHead(500).end('Server Error');
    }
    
    return;
  }

  // Default: index.html servis et (SPA routing)
  const indexPath = path.join(distDir, 'index.html');
  
  if (fs.existsSync(indexPath)) {
    console.log('📍 index.html servisi:', req.url);
    
    res.writeHead(200, { 
      'Content-Type': 'text/html',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0'
    });
    
    const content = fs.readFileSync(indexPath);
    res.end(content);
  } else {
    console.log('❌ index.html bulunamadı:', distDir);
    res.writeHead(404).end('Not Found: index.html exists at ' + distDir);
  }
});

// Server başlat
const server = http.createServer();

console.log('🚀 Port', PORT, 'da dinleniyor...');
console.log('📁 Serving from:', process.cwd());
console.log('🔍 OAuth endpoint: http://127.0.0.1:' + PORT + '/api/auth/kick/start');
console.log('🔍 Callback: /api/auth/kick/callback');
console.log('🔍 Dashboard: /dashboard?kick_connected=true&username=xxx');

server.listen(PORT, () => {
  console.log('✅ HTTP server başlatıldı!');
});

module.exports = { http, fs, path };
