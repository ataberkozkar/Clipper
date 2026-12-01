/**
 * Kick Webhook Listener Test Scripti
 * 
 * Bu script, Kick chat webhook listener'ını yerel olarak test etmek için kullanılır.
 */

import { createKickListener } from "./kick-chat.js";
import crypto from "node:crypto";

console.log("=".repeat(80));
console.log("Kick Chat Webhook Listener Testi");
console.log("=".repeat(80));

// Kick public key'ini al
async function getPublicKey() {
  try {
    const response = await fetch("https://api.kick.com/public/v1/public-key", {
      method: "GET",
    });
    
    if (!response.ok) {
      throw new Error(`Public key alımı başarısız (${response.status}): ${response.statusText}`);
    }
    
    const data = await response.json();
    console.log("✅ Public Key başarıyla alındı");
    return data.key;
  } catch (error) {
    console.error("❌ Public Key alma hatası:", error.message);
    // Placeholder public key (gerçek test için gerçek key gerekli)
    return "placeholder-public-key-for-testing";
  }
}

// Test webhook handler'ını oluştur
async function createTestHandler() {
  const publicKey = await getPublicKey();
  
  console.log("\n📦 Kick Webhook Listener oluşturuluyor...");
  
  const listener = createKickListener({
    channel: "twitch", // Twitch'den gelen eventler için test
    channelName: "clipper-test",
    secret: "test-secret-key-change-in-production",
    publicKey,
    clipAfterMs: 5000, // Test için kısa süre
    clipBeforeMs: 1000,
  });
  
  console.log("✅ Listener oluşturuldu ve hazır! (2 saniye bekleyin...)");
  
  return { listener, channelName: "clipper-test" };
}

// Test webhook event'lerini gönderme
async function sendTestEvents(handler, channelName) {
  const testUrls = [
    `https://kick.com/api/v1/webhooks/${channelName}`,
  ];
  
  console.log("\n🧪 Webhook test event'leri gönderiliyor...");
  console.log("URL:", testUrls[0]);
  
  // Test mesajı gönder
  const testMessage = {
    message: "Hello, World!",
    channel_id: "test-123",
    user_id: "test-user-456",
    username: "TestUser",
    user_color: "#FFFFFF"
  };
  
  try {
    // Test için HTTP client kullan
    const fetch = await import("node-fetch");
    const response = await fetch.default(testUrls[0], {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Message-ID": crypto.randomUUID(),
      },
      body: JSON.stringify(testMessage),
    });
    
    console.log("📩 Test mesajı gönderildi:", response.status);
  } catch (error) {
    console.log("❌ Test mesajı gönderilemedi (test ortamında beklenir):", error.message);
  }
}

// Main execution
async function main() {
  try {
    const { listener, channelName } = await createTestHandler();
    
    // Basit test loop'u - webhook gelene kadar dinle
    console.log("\n🔍 Dinleme başlatıldı... (Ctrl+C ile durdur)");
    
    // Test event gönder
    await sendTestEvents(listener, channelName);
    
    // 5 saniye dinle
    setTimeout(() => {
      console.log("\n⏳ Test süresi doldu. Script sona eriyor.");
    }, 5000);
    
  } catch (error) {
    console.error("❌ Başlangıç hatası:", error);
  }
}

main();
