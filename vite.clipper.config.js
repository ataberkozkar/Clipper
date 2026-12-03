import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { defineConfig } from "vite";
import { clipServerPlugin } from "./server/clip-api.js";

const root = path.dirname(fileURLToPath(import.meta.url));

// Vite sunucusuna doğrudan API route'larını eklemek için middleware fonksiyonu
function addApiRoutes(server) {
  // auth-http.js'den OAuth handler'ı alın
  const authModulePath = path.join(root, "server/auth-http.js");
  const httpModulePath = path.join(root, "server/auth-http.js");

  if (!fs.existsSync(authModulePath)) {
    console.warn("auth-http.js bulunamadı!");
    return;
  }

  // Server'a OAuth callback route'larını ekleyelim
  server.middlewares.use(async (req, res, next) => {
    // Tüm istekleri auth-http.js'ye gönder ve sonuçları oradan yönlendir
    try {
      const handler = await import(httpModulePath);
      
      // createSiteAuth fonksiyonunu kullan ve middleware oluştur
      if (handler.createSiteAuth) {
        const siteAuth = handler.createSiteAuth({ env: process.env });
        
        // Kick OAuth endpoint'lerini manuel olarak ekleyelim
        const KICK_AUTH_PATH = /^\/api\/auth\/kick\/(start|callback)$/;
        
        if (KICK_AUTH_PATH.test(req.url)) {
          const url = new URL(req.url, `http://${req.headers.host}`);
          const pathname = url.pathname;

          if (pathname === "/api/auth/kick/start") {
            // OAuth start endpoint
            const started = siteAuth.begin("kick", null, `https://${req.headers.host}`);
            if (!started.ok) {
              res.statusCode = started.status || 400;
              res.end(JSON.stringify({ ok: false, code: started.code, message: started.message }));
              return;
            }
            res.redirect(302, started.redirect);
            return;
          }

          if (pathname === "/api/auth/kick/callback") {
            // OAuth callback endpoint
            const finished = await siteAuth.finish("kick", url.searchParams, null, `https://${req.headers.host}`);
            if (!finished.ok) {
              res.statusCode = 403;
              res.setHeader("Content-Type", "text/plain");
              res.end(`Error: ${finished.code || "exchange"}`);
              return;
            }
            // Session cookie ayarla ve kullanıcıya yönlendir
            const secure = req.headers["x-forwarded-proto"] === "https" || req.headers.ssl;
            const sessionId = finished.session.id;
            const maxAge = 14 * 24 * 60 * 60; // 14 gün

            res.setHeader("Set-Cookie", `clipper_sid=${sessionId}; Max-Age=${maxAge}; HttpOnly; Secure=${secure}; Path=/`);
            
            // Kullanıcıya sayfa göster (başarılı bağlama sonrası)
            const pageLocation = (origin, params) => origin.replace("/api/auth/kick/callback", "/oauth-consent-test.html");
            res.redirect(302, pageLocation(`https://${req.headers.host}`, { auth_linked: true }));
            return;
          }
        }
      }
    } catch (error) {
      console.error("API route error:", error);
    }

    // Vite'e normal statik dosya servisi ile devam et
    next();
  });
}

function siteBase() {
  const raw = process.env.PAGES_BASE || "/";
  if (raw === "/") return "/";
  const trimmed = raw.replace(/^\/+|\/+$/g, "");
  return `/${trimmed}/`;
}

export default defineConfig({
  base: siteBase(),
  plugins: [
    {
      name: "clipper-auth-routes",
      configureServer(server) {
        // OAuth endpoint'lerini statik dosya servisinin ÖNCESİne ekleyelim
        const authMiddlewareOrder = 0; // İlk sırada
        
        server.middlewares.use(async (req, res, next) => {
          const authModulePath = path.join(root, "server/auth-http.js");
          // Windows'ta file:// URL formatına çevir
          const fileUrl = `file://${authModulePath}`;
          
          if (!fs.existsSync(authModulePath)) {
            console.warn("auth-http.js bulunamadı!");
            return next();
          }

          const handler = await import("file://" + authModulePath.replace(/\\/g, "/"));
          const siteAuth = handler.createSiteAuth({ env: process.env });
          
          const KICK_AUTH_PATH = /^\/api\/auth\/kick\/(start|callback)$/;
          
          if (KICK_AUTH_PATH.test(req.url)) {
            const url = new URL(req.url, `http://${req.headers.host}`);
            const pathname = url.pathname;

            if (pathname === "/api/auth/kick/start") {
              const started = siteAuth.begin("kick", null, `https://${req.headers.host}`);
              if (!started.ok) {
                res.statusCode = started.status || 400;
                res.end(JSON.stringify({ ok: false, code: started.code, message: started.message }));
                return;
              }
              res.redirect(302, started.redirect);
              return;
            }

            if (pathname === "/api/auth/kick/callback") {
              const finished = await siteAuth.finish("kick", url.searchParams, null, `https://${req.headers.host}`);
              if (!finished.ok) {
                res.statusCode = 403;
                res.setHeader("Content-Type", "text/plain");
                res.end(`Error: ${finished.code || "exchange"}`);
                return;
              }

              const secure = req.headers["x-forwarded-proto"] === "https" || req.headers.ssl;
              const sessionId = finished.session.id;
              const maxAge = 14 * 24 * 60 * 60; // 14 gün

              res.setHeader("Set-Cookie", `clipper_sid=${sessionId}; Max-Age=${maxAge}; HttpOnly; Secure=${secure}; Path=/`);
              
              const pageLocation = (origin, params) => origin.replace("/api/auth/kick/callback", "/oauth-consent-test.html");
              res.redirect(302, pageLocation(`https://${req.headers.host}`, { auth_linked: true }));
              return;
            }
          }

          next();
        });
      },
    },
    clipServerPlugin(),
  ],
  // Vite SPA appType kaldırıldı, normal API/SPA karışık mod kullanılıyor
  build: {
    rollupOptions: {
      input: {
        main: path.join(root, "index.html"),
        "oauth-consent-test": path.join(root, "public/oauth-consent-test.html"),
        "clip-sw": path.join(root, "src/clip-sw.js"),
      },
      output: {
        entryFileNames(chunk) {
          if (chunk.name === "clip-sw") return "clip-sw.js";
          return "assets/[name]-[hash].js";
        },
      },
    },
  },
  server: {
    host: "0.0.0.0",
    port: 5173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});
