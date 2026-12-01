const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const distDir = __dirname + '/dist';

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

http.createServer((req, res) => {
  if (req.method === 'OPTIONS') return res.writeHead(200).end();

  let filePath = distDir + req.url.replace(/^\//, '');
  
  // index.html için özel kontrol
  if (req.url === '/' || req.url === '/index.html') {
    filePath = distDir + '/index.html';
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
}).listen(PORT, () => {
  console.log('🚀 Static server running at http://localhost:' + PORT);
});
