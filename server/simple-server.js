const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 5175;
const HOST = '0.0.0.0';

const server = http.createServer((req, res) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  
  const parsedUrl = new URL(req.url, `http://${req.headers.host}${req.url}`);
  const pathname = parsedUrl.pathname;

  // OAuth callback endpoints (serve BEFORE static files)
  if (pathname === '/api/auth/kick/callback' || pathname === '/oauth/kick/callback') {
    return serveAuthCallback(res);
  }
  
  if (pathname === '/api/auth/kick/token' || pathname === '/oauth/kick/token') {
    return serveTokenExchange(res);
  }

  // Serve static files from public folder
  const publicPath = path.join(__dirname, '..', 'public');
  const filePath = path.resolve(publicPath, pathname + (pathname.endsWith('/') ? 'index.html' : ''));
  
  const ext = path.extname(filePath).toLowerCase();
  const contentType = {
    '.html': 'text/html',
    '.js': 'application/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.gif': 'image/gif',
  }[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404, {'Content-Type': 'text/plain'});
        res.end('404 Not Found');
      } else {
        res.writeHead(500, {'Content-Type': 'text/plain'});
        res.end('Server Error: ' + err.message);
      }
    } else {
      res.writeHead(200, {'Content-Type': contentType});
      res.end(content);
    }
  });
});

async function serveAuthCallback(res) {
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    console.log('OAuth callback params:', JSON.parse(Buffer.from(body).toString()));
    res.writeHead(200, {'Content-Type': 'text/html'});
    res.end('<h1>OAuth Callback</h1><p>Success!</p>');
  });
}

async function serveTokenExchange(res) {
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    console.log('Token exchange request:', JSON.parse(Buffer.from(body).toString()));
    res.writeHead(200, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({success: true}));
  });
}

server.listen(PORT, HOST, () => {
  console.log(`Simple server running at http://${HOST}:${PORT}`);
});
