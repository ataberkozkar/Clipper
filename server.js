import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 3000;
const distDir = __dirname + '/dist';

// Import routes from separate file
import routes from './routes.js';

const mimeTypes = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const mime = (ext) => {
  return mimeTypes[ext] || 'application/octet-stream';
};

// .env'den client credentialları oku
function getClientCredentials() {
  const envContent = fs.readFileSync('.env', 'utf8');
  return {
    KICK_CLIENT_ID: envContent.split('\n').find(line => line.startsWith('KICK_CLIENT_ID='))?.split('=')[1]?.trim(),
    KICK_CLIENT_SECRET: envContent.split('\n').find(line => line.startsWith('KICK_CLIENT_SECRET='))?.split('=')[1]?.trim()
  };
}

const clientCredentials = getClientCredentials();

// AUTH_STATE_STORE için in-memory Map
let AUTH_STATE_STORE = new Map();
const STATE_TIMEOUT_SECONDS = 900; // 15 dakika

function generateStateToken() {
  return 'oauth-state-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);
}

function validateStateAndCleanup(state) {
  const stateEntry = AUTH_STATE_STORE.get(state);
  
  if (!stateEntry) {
    return { valid: false, error: 'State bulunamadı veya geçersiz' };
  }

  if (Date.now() > stateEntry.expiresAt) {
    AUTH_STATE_STORE.delete(state);
    return { valid: false, error: `State timeout: ${STATE_TIMEOUT_SECONDS} dakika geçti.` };
  }

  AUTH_STATE_STORE.delete(state);
  
  return { 
    valid: true, 
    data: stateEntry.codeVerifier,
    expiresIn: Math.ceil((stateEntry.expiresAt - Date.now()) / 1000) 
  };
}

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return res.writeHead(200).end();

  let filePath = distDir + req.url.replace(/^\//, '');
  
  // index.html için özel kontrol
  if (req.url === '/' || req.url === '/index.html') {
    filePath = distDir + '/index.html';
  }

  // OAuth test paneli - dinamik HTML render
  if (req.url === '/oauth-live-test.html') {
    const oauthPanel = `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Clipper - Canlı OAuth Test Paneli</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-gradient-to-br from-blue-900 via-purple-900 to-indigo-900 min-h-screen">
  <div class="container mx-auto px-4 py-8 max-w-4xl">
    <!-- Header -->
    <div class="text-center mb-8">
      <h1 class="text-4xl font-bold text-white mb-2">🎬 Clipper OAuth Canlı Test</h1>
      <p class="text-gray-300">Tek sayfa, gerçek zamanlı tüm OAuth akışını test edin!</p>
    </div>

    <!-- Server Status -->
    <div id="server-status" class="bg-white/10 backdrop-blur-sm rounded-lg p-4 mb-6 border border-white/20">
      <h3 class="text-xl font-semibold text-white mb-2">📡 Durum</h3>
      <div id="status-content">
        <span class="text-yellow-300 animate-pulse">Bağlanılıyor...</span>
      </div>
    </div>

    <!-- OAuth Flow Steps -->
    <div id="oauth-flow" class="bg-white/10 backdrop-blur-sm rounded-lg p-6 border border-white/20">
    <h3 class="text-2xl font-semibold text-white mb-4">🔄 OAuth Akışı</h3>

    <!-- Step 1: Authorization -->
    <div class="mb-8">
      <div class="bg-white/5 rounded-lg p-4 mb-4 border-l-4 border-blue-500">
        <div class="flex items-center gap-3 mb-2">
          <span class="text-3xl">🔐</span>
          <h4 class="text-xl text-white font-medium">Adım 1: Authorization Request</h4>
        </div>
        <p class="text-gray-300 mb-3">Aşağıdaki butona tıklayarak authorization endpoint'ini test edin:</p>
        <button id="auth-btn" class="bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 px-6 rounded-lg transition-all shadow-lg">
          🔗 Authorization Endpoint'i Başlat
        </button>
        <div class="mt-4 p-3 bg-gray-800/50 rounded text-sm text-gray-300 break-all" id="auth-url">
          Authorization URL bekleniyor...
        </div>
      </div>
    </div>

    <!-- Step 2: Token Exchange -->
    <div class="mb-8">
      <div class="bg-white/5 rounded-lg p-4 mb-4 border-l-4 border-green-500">
        <div class="flex items-center gap-3 mb-2">
          <span class="text-3xl">⚙️</span>
          <h4 class="text-xl text-white font-medium">Adım 2: Token Exchange</h4>
        </div>
        <p class="text-gray-300 mb-3">Authorization Code ile token exchange yapın:</p>
        <button id="exchange-btn" class="bg-green-600 hover:bg-green-700 text-white font-semibold py-3 px-6 rounded-lg transition-all shadow-lg" disabled>
          🔄 Authorization Code ile Token Al
        </button>
        <div class="mt-4 p-3 bg-gray-800/50 rounded text-sm text-gray-300" id="token-info">
          Authorization code yok. Önce authorization başlatın.
        </div>
      </div>
    </div>

    <!-- Step 3: Dashboard Access -->
    <div class="mb-8">
      <div class="bg-white/5 rounded-lg p-4 mb-4 border-l-4 border-purple-500">
        <div class="flex items-center gap-3 mb-2">
          <span class="text-3xl">📊</span>
          <h4 class="text-xl text-white font-medium">Adım 3: Dashboard Access</h4>
        </div>
        <p class="text-gray-300 mb-3">Aşağıdaki link ile OAuth ile korunan dashboard'a erişin:</p>
        <a id="dashboard-link" href="#" class="inline-block bg-purple-600 hover:bg-purple-700 text-white font-semibold py-3 px-6 rounded-lg transition-all shadow-lg mt-2" disabled>
          🔐 OAuth Dashboard'a Git
        </a>
        <div class="mt-4 p-3 bg-gray-800/50 rounded text-sm text-gray-300">
          Dashboard link bekleniyor...
        </div>
      </div>
    </div>

    <!-- Step 4: Clips Endpoint -->
    <div class="mb-8">
      <div class="bg-white/5 rounded-lg p-4 mb-4 border-l-4 border-pink-500">
        <div class="flex items-center gap-3 mb-2">
          <span class="text-3xl">🎬</span>
          <h4 class="text-xl text-white font-medium">Adım 4: Clips Endpoint</h4>
        </div>
        <p class="text-gray-300 mb-3">Token ile protected clips endpoint'ini test edin:</p>
        <button id="clips-btn" class="bg-pink-600 hover:bg-pink-700 text-white font-semibold py-3 px-6 rounded-lg transition-all shadow-lg" disabled>
          🎬 Clips Endpoint'ini Çağır
        </button>
        <div class="mt-4 p-3 bg-gray-800/50 rounded text-sm text-gray-300 overflow-auto max-h-40" id="clips-response">
          Clips response bekleniyor...
        </div>
      </div>
    </div>

    <!-- Footer -->
    <div class="text-center mt-6 text-gray-400 text-sm">
      <p>OAuth akışı test paneli - Gerçek zamanlı tüm endpoint'leri içeren tek sayfa</p>
      <p class="mt-2">⚠️ Canlı OAuth token ve authorization codes kullanılır</p>
    </div>
  </div>`;

    oauthPanel += `
  <script>
    let codeVerifier = null;
    let authorizationState = null;
    let authorizationCode = null;
    const CLIENT_ID = 'oauth-client';
    const CLIENT_SECRET = 'client-secret-live';

    // Authorization start handler
    document.getElementById('auth-btn').addEventListener('click', async () => {
      try {
        // Generate PKCE code verifier and challenge
        const encoder = new TextEncoder();
        const random = Math.random().toString(36).substring(2, 45) + String.fromCharCode(65, 106);
        codeVerifier = btoa(random).replace(/[^a-z0-9]/g, '');
        
        const data = encoder.encode(codeVerifier);
        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
        const codeChallenge = Array.from(new Uint8Array(hashBuffer))
          .map(b => b.toString(16).padStart(2, '0'))
          .join('');

        // Save to localStorage for later callback
        authorizationState = btoa(Math.random().toString(36) + String.fromCharCode(65, 106)).substring(0, 32);
        
        const authUrl = 'http://localhost:3000/api/auth/kick/start?code_challenge=' + codeChallenge + '&code_challenge_method=S256';

        // Update UI
        document.getElementById('status-content').innerHTML = `
          <div class="flex items-center gap-3 text-green-400">
            <span>✅</span>
            <span>Sunucu hazır! Authorization başlatıldı.</span>
            <a href="${authUrl}" target="_blank" class="underline ml-2 hover:text-white">Endpoint'i aç →</a>
          </div>`;

        document.getElementById('auth-url').textContent = authUrl;
        
        // Disable auth button after first click
        document.getElementById('auth-btn').disabled = true;
        document.getElementById('auth-btn').classList.add('opacity-50', 'cursor-not-allowed');

      } catch (error) {
        console.error('Authorization başlatmada hata:', error);
        document.getElementById('status-content').innerHTML = `
          <span class="text-red-400">Hata: ${error.message}</span>`;
      }
    });

    // Token exchange handler
    document.getElementById('exchange-btn').addEventListener('click', async () => {
      try {
        const tokenResponse = await fetch('http://localhost:3000/api/auth/kick/callback?state=' + authorizationState, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ code_verifier: codeVerifier })
        });

        const tokenData = await tokenResponse.json();
        
        if (tokenData.success) {
          authorizationCode = tokenData.token.data.authorization_code;
          
          // Update UI
          document.getElementById('token-info').innerHTML = `
            <span class="text-green-400">✅ Token exchange başarılı!</span>
            <div class="mt-2 font-mono text-xs">
              <p><strong>Access Token:</strong> ${tokenData.token.data.access_token.substring(0, 50)}...</p>
              <p><strong>ID Token:</strong> ${tokenData.token.data.id_token.substring(0, 50)}...</p>
            </div>
          `;

          // Enable dashboard and clips buttons
          document.getElementById('dashboard-link').href = tokenData.redirect_uri + '?state=' + authorizationState;
          document.getElementById('dashboard-link').disabled = false;
          document.getElementById('clips-btn').disabled = false;

          document.getElementById('status-content').innerHTML += `
            <div class="text-green-400 mt-2">Token exchange başarılı!</div>
          `;
        } else {
          throw new Error('Token exchange başarısız: ' + tokenData.message);
        }
      } catch (error) {
        console.error('Token exchange hatası:', error);
        document.getElementById('status-content').innerHTML += `
          <div class="text-red-400 mt-2">Hata: Token exchange başarısız - ${error.message}</div>
        `;
      }
    });

    // Clips endpoint test handler
    document.getElementById('clips-btn').addEventListener('click', async () => {
      try {
        const clipsResponse = await fetch(tokenData.redirect_uri + '?state=' + authorizationState, {
          headers: {
            'Authorization': `Bearer ${tokenData.token.data.access_token}`
          }
        });

        document.getElementById('clips-response').textContent = JSON.stringify(await clipsResponse.json());
      } catch (error) {
        console.error('Clips endpoint hatası:', error);
        document.getElementById('status-content').innerHTML += `
          <div class="text-red-400 mt-2">Hata: Clips endpoint - ${error.message}</div>
        `;
      }
    });

  </script>
</body>
</html>`;

    res.setHeader('Content-Type', 'text/html');
    res.end(oauthPanel);
    
    return;
  }

  // OAuth API endpointleri
  if (req.url.startsWith('/api/auth/kick/')) {
    try {
      let authorizationCode = null;
      let state = null;

      // Parse query params
      const urlParts = req.url.split('?');
      const pathname = decodeURIComponent(urlParts[0]);
      const queryParams = urlParts.length > 1 ? new URLSearchParams(decodeURIComponent(urlParts[1])) : new URLSearchParams('');

      if (pathname === '/start') {
        // PKCE start endpoint
        const codeVerifier = btoa(Math.random().toString(36) + String.fromCharCode(65, 106))
          .replace(/[^a-z0-9]/g, '')
          .substring(0, 43);

        const encoder = new TextEncoder();
        const data = encoder.encode(codeVerifier);
        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
        const challengeArray = Array.from(new Uint8Array(hashBuffer));
        const codeChallenge = btoa(String.fromCharCode(...challengeArray));

        state = generateStateToken();
        
        // Authorization request'i Kick'e gönder
        const authResponse = await fetch('https://www.kick.com/oauth/authorize', {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json'
          },
          signal: AbortSignal.timeout(10000) // 10 saniye timeout
        });

        // Response body'yı oku ve parse et (text/html kabul edilebilir)
        let authBody;
        try {
          authBody = await authResponse.text();
        } catch (parseError) {
          console.error('❌ Kick authorization response parsing error:', parseError.message);
          authBody = await authResponse.text();
        }

        // 302 Redirect olduğu için location header'dan URL'i al
        const redirectUrl = authResponse.headers.get('location');

        if (authResponse.status !== 302 || !redirectUrl) {
          console.error('❌ Kick authorization failed:', authResponse.status, authResponse.statusText);
          return res.writeHead(500).end(`Kick authorization failed: ${authResponse.status} - ${authResponse.statusText}`);
        }

        // State ve codeVerifier'i kaydet
        AUTH_STATE_STORE.set(state, {
          state,
          codeVerifier,
          timestamp: Date.now(),
          expiresAt: Date.now() + (STATE_TIMEOUT_SECONDS * 1000)
        });

        console.log('✅ Authorization request gönderildi');
        console.log(`   State: ${state.substring(0, 30)}...`);
        console.log(`   Redirect URL: ${redirectUrl}`);

        // Kick consent sayfasına redirect et
        res.writeHead(302, { 
          'Location': redirectUrl,
          'Cache-Control': 'no-store',
          'Pragma': 'no-cache'
        });
        res.end('Redirecting to Kick authorization...');

      } else if (pathname === '/dashboard' || pathname.startsWith('/dashboard')) {
        // Dashboard endpoint - handled by routes/index.js
        return await routes.handleDashboard(req, res, clientCredentials);

      } else if (pathname === '/clips' || pathname.startsWith('/clips') || pathname.endsWith('/clips')) {
        // Clips API endpoint - handled by routes/index.js
        return await routes.handleClips(req, res, clientCredentials);

      } else if (pathname === '/callback') {
        // OAuth callback endpoint
        authorizationCode = queryParams.get('code');
        state = queryParams.get('state');

        console.log('🔁 Kick OAuth Callback received!');
        console.log(`   State: ${state ? state.substring(0, 20) + '...' : 'MISSING'}`);
        console.log(`   Code: ${authorizationCode ? authorizationCode.substring(0, 30) + '...' : 'MISSING'}`);

        // Authorization code ve state kontrolü
        if (!authorizationCode || !state) {
          console.error('❌ Missing authorization code or state in callback!');
          return res.writeHead(400).end('Missing authorization code or state');
        }

        // State doğrulama (PKCE + XSRF koruması)
        const stateValidation = validateStateAndCleanup(state);
        
        if (!stateValidation.valid) {
          console.error(`❌ State validation failed: ${stateValidation.error}`);
          return res.writeHead(400).end(stateValidation.error);
        }

        // Code verifier'ı al (PKCE doğrulaması için)
        const { codeVerifier } = stateValidation;

        // Token exchange yap
        try {
          console.log('🔄 Token exchange başlatılıyor...');
          
          const tokenFormData = new URLSearchParams();
          tokenFormData.append('grant_type', 'authorization_code');
          tokenFormData.append('client_id', clientCredentials.KICK_CLIENT_ID);
          tokenFormData.append('client_secret', clientCredentials.KICK_CLIENT_SECRET);
          tokenFormData.append('code', authorizationCode);

          const tokenResponse = await fetch('https://www.kick.com/oauth/token', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: tokenFormData.toString()
          });

          if (!tokenResponse.ok) {
            const errorText = await tokenResponse.text();
            throw new Error(`Token exchange failed: ${tokenResponse.status} - ${errorText}`);
          }

          const tokenData = await tokenResponse.json();
          
          console.log('✅ Token exchange başarılı!');
          console.log(`   Access Token (ünlü): ${tokenData.access_token.substring(0, 20)}...`);
          console.log(`   TokenType: ${tokenData.token_type}`);
          console.log(`   Expire: ${tokenData.expires_in || 'N/A'}s`);

          // Kullanıcı bilgilerini al (opsiyonel)
          let username = 'Unknown';
          if (tokenData.access_token) {
            try {
              const profileResponse = await fetch('https://www.kick.com/api/v2/user/me', {
                headers: {
                  'Authorization': `Bearer ${tokenData.access_token}`,
                  'Content-Type': 'application/json'
                }
              });

              if (profileResponse.ok) {
                const userProfile = await profileResponse.json();
                username = userProfile.username || userProfile.handle || 'Unknown';
                console.log('✅ Profil alındı:', username);
              }
            } catch (profileError) {
              console.warn('⚠️ Profil alınamadı:', profileError.message);
            }
          }

          // Dashboard'a yönlendirme
          const redirectUrl = `http://127.0.0.1:${PORT}/dashboard?kick_connected=true&username=${encodeURIComponent(username)}`;
          
          console.log('📍 Dashboard URL:', redirectUrl);

          res.writeHead(302, { 
            'Location': redirectUrl,
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            'Pragma': 'no-cache'
          });
          const jsonBody = JSON.stringify({
            success: true,
            message: 'OAuth consent flow tamamlandı! Dashboard\'a yönlendiriliyorsunuz...',
            data: {
              accessToken: tokenData.access_token.substring(0, 20) + '...',
              refreshToken: tokenData.refresh_token || null,
              username: username,
              scope: tokenData.scope || ''
            }
          });
          res.end(jsonBody);

        } catch (exchangeError) {
          console.error('❌ Token exchange hatası:', exchangeError.message);
          res.writeHead(400).end(`Token exchange failed: ${exchangeError.message}`);
        }
      } else if (pathname === '/dashboard') {
        // Dashboard sayfası - OAuth sonrası yönlendirme için
        const searchParams = new URLSearchParams(queryParams.toString());
        const kickConnected = searchParams.get('kick_connected') === 'true';
        const username = searchParams.get('username') || 'User';

        const dashboardHtml = `
<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <title>Kick OAuth Dashboard</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace;
      max-width: 900px;
      margin: 20px auto;
      padding: 20px;
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      min-height: 100vh;
      color: white;
    }
    .card {
      background: white;
      border-radius: 16px;
      padding: 30px;
      box-shadow: 0 20px 60px rgba(0,0,0,0.3);
      color: #1e293b;
    }
    h1 { margin: 0 0 15px 0; font-size: 24px; text-align: center; }
    .connected-status {
      background: #dcfce7;
      padding: 15px;
      border-radius: 8px;
      margin-bottom: 20px;
      color: #166534;
      border-left: 4px solid #22c55e;
    }
    .token-info {
      background: #f1f5f9;
      padding: 15px;
      border-radius: 8px;
      margin: 10px 0;
      font-family: monospace;
      font-size: 12px;
      word-break: break-all;
    }
    .info-box {
      background: #dbeafe;
      padding: 15px;
      border-radius: 8px;
      margin-top: 15px;
      color: #1e40af;
      border-left: 4px solid #3b82f6;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>🎉 Kick OAuth Dashboard</h1>
    
    ${kickConnected ? `
      <div class="connected-status">✅ Kick hesabınız başarıyla bağlandı!</div>
      
      <h3>📊 Bağlı Hesap Bilgileri:</h3>
      <p><strong>Kullanıcı Adı:</strong> ${username}</p>
      
      <h3>🔐 Token Bilgileri:</h3>
      <div class="token-info">
        <strong>Access Token:</strong><br>
        ${tokenData?.access_token ? tokenData.access_token.substring(0, 20) + '...' : 'N/A'}
      </div>
      
      <div class="info-box">
        🎯 OAuth flow başarıyla tamamlandı!<br>
        Şimdi Kick API kullanarak içerik çekebilir veya başka entegrasyonlar yapabilirsiniz.
      </div>
    ` : `
      <div style="background: #dcfce7; padding: 15px; border-radius: 8px; margin-bottom: 20px; color: #166534;">
        🚧 Dashboard geliştiriliyor...<br><br>
        OAuth konsenti sonrası buraya yönlendirildiniz. Kullanıcı bilgileri kısa süre içinde görünür.
      </div>
    `}
    
    <div style="text-align: center; margin-top: 20px;">
      <a href="/" style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 12px 24px; border-radius: 8px; text-decoration: none; display: inline-block;">Ana Sayfaya Dön</a>
    </div>
  </div>
</body>
</html>`;

        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(dashboardHtml);

      } else {
        // Default: static file servisi
        
        // OAuth test paneli için özel endpoint - statik dosyayı read ve serve et
        if (req.url === '/oauth-live-test.html' || req.url.startsWith('/oauth-live-test')) {
          const oauthPath = path.join(distDir, 'public', 'oauth-live-test.html');
          fs.readFile(oauthPath, (err, data) => {
            if (err) return res.writeHead(500).end('Error reading OAuth test panel');
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(data);
          });
          return;
        }
        
        fs.stat(filePath, (err, stats) => {
          if (err) return res.writeHead(404).end('Not found');
          
          fs.readFile(filePath, (err, data) => {
            if (err) return res.writeHead(500).end('Error');
            
            const ext = path.extname(req.url);
            res.writeHead(200, { 'Content-Type': mime(ext) });
            res.end(data);
          });
        });
      }

    } catch (error) {
      console.error('API error:', error);
      res.writeHead(500).end(`Internal server error: ${error.message}`);
    }
  } else {
    // Static file servisi
    fs.stat(filePath, (err, stats) => {
      if (err) return res.writeHead(404).end('Not found');
      
      fs.readFile(filePath, (err, data) => {
        if (err) return res.writeHead(500).end('Error');
        
        const ext = path.extname(req.url);
        res.writeHead(200, { 'Content-Type': mime(ext) });
        res.end(data);
      });
    });
  }
}).listen(PORT, () => {
  console.log('🚀 OAuth-enabled server running at http://127.0.0.1:' + PORT);
});
