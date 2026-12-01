"use client";

import { useEffect, useState } from "react";

/** 
 * Dashboard - OAuth giriş sonrası kullanıcı profili ve klip geçmişi.
 */
export default function DashboardPage() {
  const [user, setUser] = useState(null);
  const [clips, setClips] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadDashboard() {
      // Kullanıcı profili ve token bilgisi
      try {
        const sessionRes = await fetch("/api/session/me");
        if (!sessionRes.ok) {
          console.error("Session bilgi yüklenemedi, çıkış yapıyoruz:", sessionRes.status);
          window.location.href = "/";
          return;
        }
        
        const data = await sessionRes.json();
        setUser(data);
        
        // Eğer user ID varsa klipleri yükle
        if (data.user?.id) {
          await loadClips(data.user.id);
        } else {
          console.log("User ID bulunamadı, boş clip listesi gösteriliyor");
          setClips([]);
        }
      } catch (err) {
        console.error("Dashboard yüklemeyi başlatamadım:", err);
      } finally {
        setLoading(false);
      }
    }

    async function loadClips(userId) {
      try {
        const clipRes = await fetch("/api/clips");
        
        if (!clipRes.ok) {
          console.error("Clips yükleme hatası:", clipRes.status, await clipRes.text());
          setClips([]);
          return;
        }
        
        const data = await clipRes.json();
        // Clips API mock verisi "clips" array içinde döndürüyor
        setClips(data.clips || []);
      } catch (err) {
        console.error("Klipleri yüklemeyi başlatamadım:", err);
      } finally {
        // Loading state'i bitir
      }
    }

    loadDashboard();
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-syne font-bold text-3xl text-cyan-400">Yükleniyor...</div>
      </div>
    );
  }

  if (!user) {
    window.location.href = "/";
    return null;
  }

  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-900 to-slate-800 text-white">
      {/* Header */}
      <header className="bg-black/40 backdrop-blur-md border-b border-cyan-500/30">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between">
          <h1 className="text-2xl font-bold text-cyan-400 flex items-center gap-3">
            <span>📋</span> Dashboard
          </h1>
          <div className="flex items-center gap-4">
            <span className="text-sm text-slate-300">Giriş Yapıldı: {user?.displayName || user?.name || "Kullanıcı"}</span>
            <a href="/logout" className="px-4 py-2 bg-red-500/20 hover:bg-red-500/30 rounded-lg text-sm font-medium transition-colors">Çıkış Yap</a>
          </div>
        </div>
      </header>

      {/* User Profile */}
      <section className="max-w-6xl mx-auto px-6 py-8">
        <div className="bg-slate-800/50 rounded-xl p-6 border border-cyan-500/30 mb-8">
          <h2 className="text-xl font-semibold mb-4 text-cyan-300">👤 Kullanıcı Profili</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <div className="text-sm text-slate-400 mb-1">Kullanıcı Adı</div>
              <div className="font-medium text-lg">{user?.displayName || user?.name || "-"}</div>
            </div>
            {user?.email && (
              <div>
                <div className="text-sm text-slate-400 mb-1">E-posta</div>
                <div className="font-medium text-lg">{user?.email}</div>
              </div>
            )}
            <div>
              <div className="text-sm text-slate-400 mb-1">Platform</div>
              <div className="font-medium text-lg capitalize">{user?.platform || "Kick"}</div>
            </div>
            {user?.userId && (
              <div>
                <div className="text-sm text-slate-400 mb-1">User ID</div>
                <div className="font-mono text-sm bg-slate-900 px-3 py-2 rounded-lg border border-slate-700">{user?.userId}</div>
              </div>
            )}
          </div>
        </div>

        {/* Clips List */}
        <div className="bg-slate-800/50 rounded-xl p-6 border border-cyan-500/30">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-xl font-semibold text-cyan-300">🎬 Alınan Klipler</h2>
            {clips.length > 0 && (
              <span className="px-4 py-2 bg-cyan-500/20 rounded-lg text-sm font-medium">{clips.length} klip</span>
            )}
          </div>

          {clips.length === 0 ? (
            <div className="text-slate-400">Henüz hiç klip alınmadı.</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {clips.map((clip, index) => (
                <div key={clip.id || clip.clip_id || `clip-${index}`} className="bg-slate-900/50 rounded-xl p-5 border border-cyan-500/20 hover:border-cyan-500/40 transition-all group">
                  {clip.url && (
                    <a href={clip.url} target="_blank" rel="noopener noreferrer" className="block w-full bg-cyan-500/10 hover:bg-cyan-500/20 rounded-lg p-3 text-center transition-colors group-hover:underline">
                      <div className="text-cyan-400 font-medium truncate text-sm">{clip.url}</div>
                    </a>
                  )}
                  
                  <h3 className="font-semibold mb-3 line-clamp-2 text-lg leading-tight">{clip.title || "Klip başlığı yok"}</h3>
                  
                  {clip.channel_name && (
                    <div className="text-xs text-slate-400 mb-1">
                      Kanal: {clip.channel_name}
                    </div>
                  )}
                  {clip.created_at && (
                    <div className="text-xs text-slate-500 mb-1">
                      Yüklendi: {new Date(clip.created_at).toLocaleString("tr-TR")}
                    </div>
                  )}
                  {clip.start_time && (
                    <div className="text-xs text-slate-500 mb-1">
                      Başlangıç: {new Date(clip.start_time * 1000).toLocaleString("tr-TR")}
                    </div>
                  )}
                  {clip.duration && (
                    <div className="text-xs text-cyan-400 mb-2 font-medium">
                      Süre: {formatDuration(clip.duration)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Footer */}
      <footer className="max-w-6xl mx-auto px-6 py-8 text-center text-slate-500 text-sm">
        Clipper Dashboard v1.0.0 - {clips.length} klip alınmış
      </footer>
    </main>
  );
}

function formatDuration(seconds) {
  if (!seconds || isNaN(seconds)) return "-";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  
  if (h > 0) {
    return `${h} saat ${m} dk ${s} sn`;
  }
  if (m > 0) {
    return `${m} dakika ${s} saniye`;
  }
  return `${seconds} saniye`;
}
