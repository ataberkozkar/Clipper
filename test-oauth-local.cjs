const http = require('http');
const fs = require('fs');

// .env dosyasını oku
const envContent = fs.readFileSync('.env', 'utf-8');
const match = envContent.match(/KICK_CLIENT_ID=(.+)/);
const KICK_CLIENT_ID = match ? match[1].trim() : null;
const PORT = 3000;

console.log('=== Kick OAuth Lokal Test Arayüzü ===\n');
console.log(`KICK_CLIENT_ID: ${KICK_CLIENT_ID ? '✅ Mevcut' : '❌ Eksik'}\n`);

// Basit test HTML sayfası oluştur ve localhost sunucu başlat
const html = `
<!DOCTYPE html>
<html lang="tr">
<head>
    <meta charset="UTF-8">
    <title>Clipper - OAuth Test</title>
    <style>
        body { font-family: system-ui, sans-serif; max-width: 600px; margin: 50px auto; padding: 20px; }
        .card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 20px; margin: 10px 0; }
        button { background: #3b82f6; color: white; border: none; padding: 10px 20px; border-radius: 6px; cursor: pointer; font-size: 14px; }
        button:hover { background: #2563eb; }
        .status { margin-top: 10px; padding: 10px; border-radius: 6px; display: none; }
        .success { background: #dcfce7; color: #166534; }
        .error { background: #fee2e2; color: #991b1b; }
    </style>
</head>
<body>
    <h1>🚀 Clipper OAuth Test</h1>
    
    <div class="card">
        <h3>Giriş Seçenekleri</h3>
        <p>Kick OAuth ile giriş yapın:</p>
        <button onclick="initiateKickOAuth()">🦶 Kick ile Giriş Yap</button>
        
        <div id="status" class="status"></div>
    </div>

    <script>
        const CLIENT_ID = '${KICK_CLIENT_ID || 'NOKLID'}';
        const API_BASE = 'https://kick.com/api/v2';
        const REDIRECT_URI = window.location.origin + '/api/auth/kick/callback';
        const STATE_SECRET = 'kick-oauth-state-secret';

        async function initiateKickOAuth() {
            if (CLIENT_ID === 'NOKLID') {
                showStatus('❌ Client ID eksik! .env dosyasını kontrol edin.', true);
                return;
            }

            showStatus('⏳ Kick OAuth başlatılıyor...', false);

            try {
                const crypto = window.crypto.subtle;
                const state = btoa(Math.random().toString(36) + Date.now());
                
                // Kick'e yönlendir
                const url = new URL('https://kick.com/oauth/authorize');
                url.searchParams.append('client_id', CLIENT_ID);
                url.searchParams.append('redirect_uri', REDIRECT_URI.replace(window.location.origin, window.location.origin));
                url.searchParams.append('response_type', 'code');
                url.searchParams.append('state', state);

                // Kullanıcıyı Kick'e yönlendir
                window.location.href = url;
            } catch (error) {
                console.error('[OAuth] Başlatma hatası:', error);
                showStatus('❌ OAuth başlatmada hata: ' + error.message, true);
            }
        }

        function showStatus(message, isError = false) {
            const el = document.getElementById('status');
            el.textContent = message;
            el.style.display = isError ? 'block' : (message.startsWith('⏳') ? 'none' : 'block');
            el.className = 'status ' + (isError ? 'error' : (message.includes('başarılı') ? 'success' : ''));
        }

        // Kick callback simülasyonu (backend'den gelecek)
        window.addEventListener('load', () => {
            const urlParams = new URLSearchParams(window.location.search);
            if (urlParams.has('code')) {
                showStatus('✅ Code alındı: ' + urlParams.get('code').substring(0, 20) + '...', false);
                console.log('[Callback] Code:', urlParams.get('code'));
                console.log('[Callback] State:', urlParams.get('state'));
            } else if (urlParams.has('error')) {
                showStatus('❌ Hata: ' + urlParams.get('error'), true);
            }
        });
    </script>
</body>
</html>`;

const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    
    // API endpoint'lerini simulate et
    if (url.pathname.startsWith('/api/')) {
        if (url.pathname === '/api/auth/kick/callback') {
            if (!url.searchParams.has('code')) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Code parametresi gerekli' }));
                return;
            }

            // Token exchange simülasyonu (gerçek backend yerine)
            const code = url.searchParams.get('code');
            const state = url.searchParams.get('state');

            console.log(`[Callback Sim] Code: ${code}, State: ${state}`);

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
                success: true,
                message: 'OAuth callback simülasyonu başarılı',
                code,
                state,
                user: {
                    id: '12345',
                    name: 'testuser',
                    username: 'testuser'
                }
            }));
        } else {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('Not found');
        }
    } else {
        // Ana sayfa
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(html);
    }
});

server.listen(PORT, () => {
    console.log(`\n✅ Test sunucusu başlatıldı: http://localhost:${PORT}`);
    console.log(`   - Ana sayfa: http://localhost:${PORT}`);
    console.log(`   - OAuth callback: http://localhost:${PORT}/api/auth/kick/callback`);
    console.log(`\n📝 Test adımları:`);
    console.log(`   1. Tarayıcıda http://localhost:${PORT} adresine git`);
    console.log(`   2. "Kick ile Giriş Yap" butonuna tıkla`);
    console.log(`   3. Kick OAuth popup açılacak`);
    console.log(`   4. Kick'te giriş yap ve callback'e yönlendir`);
});
