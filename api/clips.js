import { samePath } from "../server/host-route.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Clips API Endpoint
 * OAuth sonrası gelen user ID ile Kick'ten klipleri çeker.
 */
async function fetchClipsFromKick(channelId, bearerToken) {
  const url = `https://kick.com/api/v1/channels/${channelId}/clips`;
  
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${bearerToken}`,
        Accept: "application/json",
        "User-Agent": "Clipper/1.0.0",
      },
    });

    if (!res.ok) {
      const errorText = await res.text();
      console.error(`Clips API hatası (${res.status}): ${errorText}`);
      throw new Error(`Kick clips API: ${res.status} ${errorText}`);
    }

    const data = await res.json();
    return data.items || [];
  } catch (err) {
    console.error("Clips yükleme hatası:", err);
    return [];
  }
}

export async function GET(request, context) {
  // Query parametrelerini oku
  const { searchParams } = new URL(request.url);
  const userIdParam = searchParams.get("userId");
  
  // Eğer user ID yoksa veya boşsa, mock veri döndür
  if (!userIdParam || userIdParam.trim() === "") {
    console.log("/api/clips çağrıldı ama userId parametresi yok. Mock veri döndürülüyor.");
    
    return Response.json({
      items: [
        {
          id: "mock-1",
          clip_id: "clip_001",
          channel_id: "123456",
          title: "Epic Gameplay Moment #1",
          url: "https://kick.com/yourchannel/clips/epic-gameplay-moment-1",
          thumbnail_url: "https://images.kick.com/thumbnails/default.jpg",
          created_at: new Date().toISOString(),
          duration: 59,
          views: 1234,
        },
        {
          id: "mock-2", 
          clip_id: "clip_002",
          channel_id: "123456",
          title: "Amazing Reaction Clip",
          url: "https://kick.com/yourchannel/clips/amazing-reaction-clip",
          thumbnail_url: "https://images.kick.com/thumbnails/default.jpg",
          created_at: new Date(Date.now() - 86400000).toISOString(), // 1 gün önce
          duration: 45,
          views: 987,
        },
      ],
      user_id: userIdParam || "anonymous",
    });
  }

  // Kullanıcının Kick'ten token'ını al (auth middleware üzerinden)
  const authHeader = request.headers.get("authorization");
  
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    console.log("Auth header eksik veya geçersiz. Mock veri döndürülüyor.");
    return Response.json({
      items: [],
      error: "Unauthorized",
      user_id: userIdParam,
    }, { status: 401 });
  }

  const bearerToken = authHeader.split("Bearer ")[1];
  
  // Channel ID'yi bul (token ile linked channel)
  let channelId = userIdParam;
  
  // Eğer token var ama user ID yetkisiz ise, mock döndür
  if (!channelId || channelId.trim() === "") {
    console.log("Channel ID eksik. Mock veri döndürülüyor.");
    return Response.json({
      items: [],
      error: "No channel specified",
      user_id: userIdParam,
    });
  }

  // Clips'i fetch et
  const clips = await fetchClipsFromKick(channelId, bearerToken);

  return Response.json({
    items: clips,
    user_id: channelId,
    count: clips.length,
  });
}

export async function POST(request, context) {
  // Klip oluşturma endpoint'i (gelecekte kullanılabilir)
  const authHeader = request.headers.get("authorization");
  
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json();
  
  // Klip oluşturma mantığı burada eklenebilir
  console.log("Klip oluşturma isteği:", body);

  return Response.json({
    message: "Klip oluşturuldu (mock)",
    clip_id: `clip_${Date.now()}`,
    channel_id: body.channel_id,
    title: body.title,
  });
}
