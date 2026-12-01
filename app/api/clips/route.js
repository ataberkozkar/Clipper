/**
 * /api/clips - Kick Channels API'den snapshot video verilerini döndürür.
 */
import { NextResponse } from "next/server";

export const runtime = "edge";
const KICK_CLIENT_ID = process.env.KICK_CLIENT_ID;
const KICK_CLIENT_SECRET = process.env.KICK_CLIENT_SECRET;

// Kick API video cache (7 gün)
let clipsCache = [];
let lastFetchedAt = null;
const CACHE_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 gün

export async function GET(request, { searchParams }) {
  const cacheControlHeaders = [
    "cache-control",
    "public, max-age=60"
  ].map(h => `${h}: ${h.split(", ").at(1)}`);

  // Cache kontrolü
  const now = Date.now();
  
  // Eğer cache varsa ve süresi dolmamışsa (ya da credential yoksa), cache kullan
  if (clipsCache.length > 0 && lastFetchedAt && now - lastFetchedAt < CACHE_DURATION_MS) {
    console.log(`Cache'den klip verisi döndürülüyor (${clipsCache.length} video)`);
    const headersList = new Headers();
    cacheControlHeaders.forEach(h => headersList.set(h.split(", ").at(1), h.replace("public, ", "")));
    
    return NextResponse.json({ 
      clips: clipsCache, 
      count: clipsCache.length,
      lastFetchedAt
    }, { 
      status: 200, 
      headers: headersList 
    });
  }

  // Cache yoksa ya da süresi dolmuşsa Kick API'den snapshot videos al
  console.log("Kick Channels API'den video listesi alınacak");

  try {
    const credentials = `${KICK_CLIENT_ID}:${KICK_CLIENT_SECRET}`;
    const token = Buffer.from(credentials).toString("base64");

    // Fetch all available snapshots
    let cursor = null;
    let allVideos = [];
    let hasMore = true;

    while (hasMore) {
      const url = `https://kick.com/api/v2/channels/snapshots?cursor=${cursor || ''}`;
      
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json"
        }
      });

      if (!response.ok) {
        console.error("Kick API çağrısı hatası:", response.status, await response.text());
        break;
      }

      const data = await response.json();
      
      // Snapshot verilerini normalize et
      if (data.data) {
        allVideos = [...allVideos, ...data.data];
        
        cursor = data.meta?.cursor || null;
        hasMore = data.meta?.next_cursor !== null;
      }

      console.log(`Batch alindi: ${data.data?.length} video (${cursor || 'no-cursor'})`);
    }

    // Video URL'lerini normalize et (Kick'de snapshot URL'si zaten mevcut)
    const normalizedVideos = allVideos.map(video => ({
      id: `${video.id}`,
      title: video.title || video.description?.substring(0, 50) + "...",
      description: video.description || "",
      url: video.url,
      thumbnail_url: video.thumbnail_url,
      duration: formatDuration(video.duration_seconds),
      view_count: video.view_count?.toLocaleString() || "0",
      created_at: new Date(video.created_at).toISOString(),
      channel_id: video.channel_id?.toString(),
      channel_name: video.channel_name || "",
      // Kick snapshot videos için special endpoint mapping
      download_url: `https://api.vidstack.tv/clipper/direct-download?url=${encodeURIComponent(video.url)}`
    }));

    // Cache'e ekle
    clipsCache = normalizedVideos;
    lastFetchedAt = now;

    const headersList = new Headers();
    cacheControlHeaders.forEach(h => headersList.set(h.split(", ").at(1), h.replace("public, ", "")));

    return NextResponse.json({ 
      clips: clipsCache, 
      count: clipsCache.length,
      lastFetchedAt
    }, { 
      status: 200, 
      headers: headersList 
    });

  } catch (e) {
    console.error("Kick API çağrısı hatası:", e);
    
    // API hatasıysa boş cache veya mock data dön
    return NextResponse.json({ 
      clips: [], 
      count: 0,
      error: "API hatası",
      message: "Klip videos yüklenemedi. Lütfen daha sonra tekrar deneyin." 
    }, { status: 503 });
  }
}

export async function GET(request) {
  console.log("/api/clips: Kick API'den video listesi döndürülüyor");
  return NextResponse.json({ clips: clipsCache, count: clipsCache.length });
}
