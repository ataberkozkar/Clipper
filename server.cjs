const http = require('http');
const fs = require('fs');
const path = require('path');

console.log('📂 Script konumu:', process.cwd());
console.log('📁 Dist klasörü:', __dirname + '/dist');
console.log('🔍 index.html var mı?', fs.existsSync(__dirname + '/dist/index.html'));

const PORT = process.env.PORT || 3000;
const distDir = __dirname + '/dist';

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

    console.log('🔍 İstek alındı:', req.url);

    let filePath;

    // SPA index.html için kontrol - root veya index.html istekleri
    if (req.url === '/' || req.url === '/index.html') {
        filePath = path.join(distDir, 'index.html');
    } 
    // Assets path'leri - doğrudan dist/assets/ klasöründen yükle
    else if (req.url.startsWith('/assets/')) {
        filePath = path.join(distDir, req.url);
        console.log('📦 Asset istek:', req.url, '->', filePath);
        
        // Assets klasöründe kontrol et
        const assetsDir = path.join(distDir, 'assets');
        const assetFileName = req.url.replace(/^\/?assets\//, '');
        
        // Eğer dosya var mı kontrol et - /assets/ dosyaAdı şeklinde
        filePath = path.join(assetsDir, assetFileName);
    }
    // Diğer SPA route'ları
    else if (!req.url.includes('.') || ['/about', '/blog', '/dashboard'].includes(req.url)) {
        console.log('📍 SPA route:', req.url);
        filePath = path.join(distDir, 'index.html');
    }
    // Normal statik dosya istekleri
    else {
        filePath = path.join(distDir, req.url);
    }

    fs.stat(filePath, (err, stats) => {
        if (err) {
            console.log('❌ Dosya bulunamadı:', err.code, filePath);
            
            // Eğer SPA ise ve dosya yoksa index.html dön
            const isHtmlRequest = req.url === '/' || 
                                  req.url.startsWith('/index.html') ||
                                  !req.url.includes('.') || 
                                  ['/about', '/blog', '/dashboard'].includes(req.url);
            
            if (isHtmlRequest) {
                console.log('📍 SPA fallback aktif');
                filePath = path.join(distDir, 'index.html');
                fs.readFile(filePath, (e, data) => {
                    if (e) return res.writeHead(500).end('Server Error: ' + e.message);
                    const ext = '.html';
                    res.writeHead(200, { 
                        'Content-Type': mime(ext),
                        'Cache-Control': 'no-store, no-cache, must-revalidate',
                        'Pragma': 'no-cache',
                        'Expires': '0',
                        'Timestamp': Date.now(),
                        'Content-Disposition': 'inline'
                    });
                    res.end(data);
                });
            } else {
                console.log('📍 404 dönüyor (SPA fallback da değil)');
                return res.writeHead(404).end('Not found');
            }
        } else {
            console.log('✅ Dosya bulundu:', filePath);
            
            const ext = path.extname(filePath).toLowerCase();
            const contentType = mime(ext);
            
            fs.readFile(filePath, (err, data) => {
                if (err) {
                    console.error('❌ Dosya okuma hatası:', err.message);
                    return res.writeHead(500).end('Server Error');
                }
                
                console.log('📄 Content-Type:', contentType);
                
                // Cache kontrolü - images ve assets için cache et, diğerleri için no-cache
                const cacheControl = ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', 
                                     '.woff', '.woff2', '.ttf'].includes(ext) 
                    ? 'public, max-age=31536000'  // 1 yıl
                    : 'no-store, no-cache, must-revalidate';
                
                res.writeHead(200, { 
                    'Content-Type': contentType,
                    'Cache-Control': cacheControl,
                    'Pragma': cacheControl.split(',')[0].trim(),
                    'Content-Disposition': ext && ['.png', '.jpg'].includes(ext) ? 'attachment' : 'inline'
                });
                
                res.end(data);
            });
        }
    });
}).listen(PORT, () => {
    console.log('🚀 Static server running at http://localhost:' + PORT);
    console.log('✅ Asset mapping aktif: /assets/* path\'leri dist/assets/ klasöründen servis edilecek');
});
