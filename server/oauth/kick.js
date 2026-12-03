import fetch from "node-fetch";

/**
 * Kick OAuth Token Exchange İşleme Mantığı
 * 
 * Bu modül, Kick OAuth flow'u için gerekli token exchange işlemlerini sağlar:
 * - Auth code ile access token alma
 * - Refresh token yönetimi
 * - User info retrieval
 */

const TOKEN_ENDPOINT = "https://kick.com/oauth/token";
const USER_INFO_ENDPOINT = "https://api.kick.com/api/v1/user/me";

/**
 * Kick'ten access token alma
 * @param {string} authCode - OAuth authorization code
 * @returns {Promise<Object>} Access token ve user info
 */
/**
 * Global AUTH_STATE_STORE'a erişim için export
 */
export const AUTH_STATE_STORE = new Map();

export async function createKickTokenExchange(authCode, codeVerifier, state) {
  try {
    const clientId = process.env.KICK_CLIENT_ID;
    const clientSecret = process.env.KICK_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      throw new Error("KICK_CLIENT_ID ve KICK_CLIENT_SECRET environment değişkenleri gerekli");
    }

    // Token exchange isteği - redirect_uri OAuth başlatma URL'i ile aynı olmalı
    const redirectUri = new URL("/api/auth/kick/callback", process.env.NEXT_PUBLIC_URL || "http://localhost:3000").href;

    // Kick OAuth'da state parametresi ve code_verifier gereklidir (PKCE)
    // Local test için de bu parametreler gerekli

    const response = await fetch(TOKEN_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        client_secret: clientSecret,
        code: authCode,
        code_verifier: codeVerifier || "", // PKCE için gerekli
        redirect_uri: redirectUri,
        state: state || "", // XSRF koruması için gerekli
      }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(`Kick token exchange hatası (${response.status}): ${errorData.error?.message || response.statusText}`);
    }

    const data = await response.json();

    // Access token ile user info'yu al
    const userInfoResponse = await fetch(USER_INFO_ENDPOINT, {
      headers: {
        Authorization: `Bearer ${data.access_token}`,
      },
    });

    if (!userInfoResponse.ok) {
      throw new Error(`UserInfo hatası (${userInfoResponse.status}): ${userInfoResponse.statusText}`);
    }

    const userInfo = await userInfoResponse.json();

    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token || null,
      expires_in: data.expires_in || 3600,
      token_type: data.token_type || "Bearer",
      user: userInfo,
    };

  } catch (error) {
    console.error("[Kick OAuth] Token exchange hatası:", error);
    throw error;
  }
}

/**
 * Kick refresh token ile token yenileme
 * @param {string} refreshToken - Refresh token
 * @returns {Promise<Object>} Yenilenmiş access token
 */
export async function refreshKickToken(refreshToken) {
  try {
    const clientId = process.env.KICK_CLIENT_ID;
    const clientSecret = process.env.KICK_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      throw new Error("KICK_CLIENT_ID ve KICK_CLIENT_SECRET environment değişkenleri gerekli");
    }

    const response = await fetch(TOKEN_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
      }),
    });

    if (!response.ok) {
      throw new Error(`Refresh token hatası (${response.status}): ${response.statusText}`);
    }

    const data = await response.json();
    
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token || refreshToken,
      expires_in: data.expires_in || 3600,
      token_type: data.token_type || "Bearer",
    };

  } catch (error) {
    console.error("[Kick OAuth] Refresh token hatası:", error);
    throw error;
  }
}

/**
 * Kick'ten user info alma (auth gerekli)
 * @param {string} accessToken - Access token
 * @returns {Promise<Object>} Kullanıcı bilgileri
 */
export async function getKickUserInfo(accessToken) {
  try {
    const response = await fetch(USER_INFO_ENDPOINT, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (!response.ok) {
      throw new Error(`User info hatası (${response.status}): ${response.statusText}`);
    }

    return await response.json();

  } catch (error) {
    console.error("[Kick OAuth] User info hatası:", error);
    throw error;
  }
}

/**
 * Kick API'den protected endpoint'lerde yetkilendirme kontrolü
 * @param {string} accessToken - Access token
 * @returns {boolean} Yetkilendirme durumu
 */
export async function checkKickAuthorization(accessToken) {
  try {
    const clientId = process.env.KICK_CLIENT_ID;
    
    if (!clientId) {
      return false;
    }

    // Kullanıcı kimliği doğrulaması için user info isteği
    await getKickUserInfo(accessToken);
    return true;

  } catch (error) {
    console.error("[Kick OAuth] Authorization hatası:", error);
    return false;
  }
}
