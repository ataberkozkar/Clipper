const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const distDir = path.join(__dirname, 'dist');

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
    '.ttf': 'font/ttf',
};

const mime = (ext) => {
    const extLower = ext.toLowerCase();
    return mimeTypes[extLower] || 'application/octet-stream';
};

http.createServer((req, res) => {
    if (req.method === 'OPTIONS') return res.writeHead(200).end();

    console.log('🔍 İstek:', req.url);

    let filePath;

    // API route'ları için proxy (OAuth callback vb.)
    if (req.url.startsWith('/api/')) {
        console.log('📡 API route çağrısı:', req.url);
        
        // OAuth endpoint'lerini handle et
        const apiPath = new URL(req.url, `http://localhost:${PORT}`).pathname;
        
        let response;
        
        if (apiPath === '/api/auth/kick/start') {
            // Kick OAuth start - environment değişkenleri ile çalışmalı
            console.log('🔑 KICK_CLIENT_ID:', process.env.KICK_CLIENT_ID ? 'SET' : 'NOT SET');
            console.log('🔑 KICK_CLIENT_SECRET:', process.env.KICK_CLIENT_SECRET ? 'SET*' : 'NOT SET');
            
            // HTML response - OAuth butonu var mı kontrol et
            fs.readFile(path.join(distDir, 'index.html'), (err, data) => {
                if (err) return res.writeHead(500).send('Error');
                res.writeHead(200, {'Content-Type': 'text/html'});
                res.end(data);
            });
            
        } else if (apiPath === '/callback') {
            console.log('🔁 Kick callback alınacak');
            fs.readFile(path.join(distDir, 'index.html'), (err, data) => {
                if (err) return res.writeHead(500).send('Error');
                res.writeHead(200, {'Content-Type': 'text/html'});
                res.end(data);
            });
            
        } else {
            // Diğer API istekleri için JSON fallback
            res.writeHead(200, {'Content-Type': 'application/json'});
            res.end(JSON.stringify({ success: true, url: req.url }));
        }
        
    } else {
        // Static file serving
        filePath = path.join(distDir, (req.url === '/' ? '/index.html' : req.url));
        
        fs.readFile(filePath, (err, data) => {
            if (err) {
                console.error('❌ Dosya bulunamadı:', filePath);
                return res.writeHead(404).end('File not found');
            }
            
            const type = mime(path.extname(filePath));
            res.writeHead(200, {'Content-Type': type});
            res.end(data);
        });
    }
}).listen(PORT, () => {
    console.log(''.join(['\n', '═══════════════════════════════════════', '', '🚀 Static server başlatıldı!', '', 'URL: http://localhost:' + PORT, '', 'Test sayfaları:', '  - Ana sayfa (Kick giriş butonu): http://localhost:' + PORT, '  - Dashboard mock: http://localhost:' + PORT + '/dashboard-mock.html', '  - Clip SW.js: http://localhost:' + PORT + '/clip-sw.js', '', '═══════════════════════════════════════']).join('\n'));
    console.log('');
});

console.log('🎯 Kick OAuth test için URL:', 'http://localhost:' + PORT);