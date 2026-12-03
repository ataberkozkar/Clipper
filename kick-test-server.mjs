import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const htmlContent = readFileSync('kick-oauth-test.html', 'utf8');

const server = createServer((req, res) => {
  console.log(`[OAuth Server] ${new Date().toISOString()} - ${req.method} ${req.url}`);
  
  if (req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(htmlContent);
  } else {
    res.writeHead(404, {'Content-Type': 'text/plain'});
    res.end('Not found');
  }
});

server.listen(3001, '127.0.0.1', () => {
  console.log('[OAuth Server] Çalışıyor: http://localhost:3001/');
});

console.log('[OAuth Server] HTTP server başlatıldı!');
