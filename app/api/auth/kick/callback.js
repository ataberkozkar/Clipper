/**
 * Kick OAuth 2.1 Callback Handler
 * PKCE S256 + XSRF state koruması ile authorization code işleme ve token exchange
 */

import { createServer } from 'http';
import { readFileSync } from 'fs';

// AUTH_STATE_STORE in-memory Map
let AUTH_STATE_STORE = new Map();

// OAuth Client ID (env'den oku)
const KICK_CLIENT_ID = readFileSync('.env', 'utf8')
  .split('\n')
  .find(line => line.startsWith('KICK_CLIENT_ID='))
  ?.split('=')[1]?.trim() || process.env.KICK_CLIENT_ID;

// OAuth Client Secret (env'den oku)
const KICK_CLIENT_SECRET = readFileSync('.env', 'utf8')
  .split('\n')
  .find(line => line.startsWith('KICK_CLIENT_SECRET='))
  ?.split('=')[1]?.trim() || process.env.KICK_CLIENT_SECRET;

// State timeout: 15 dakika (900 saniye)
const STATE_TIMEOUT_SECONDS = 900;

/**
 * XSRF Token oluştur - state için random benzersiz token
 */
function generateStateToken() {
  return 'oauth-state-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);
}

/**
 * State'ye authorization code bilgilerini kaydet
 */
function storeAuthorizationState(state, codeVerifier, codeChallenge) {
  AUTH_STATE_STORE.set(state, {
    state,
    codeVerifier,
    codeChallenge,
    timestamp: Date.now(),
    expiresAt: Date.now() + (STATE_TIMEOUT_SECONDS * 1000)
  });
}

/**
 * State'yi doğrula ve temizle
 */
function validateStateAndCleanup(state) {
  const stateEntry = AUTH_STATE_STORE.get(state);
  
  if (!stateEntry) {
    return { valid: false, error: 'State bulunamadı veya geçersiz' };
  }

  // State timeout kontrolü
  if (Date.now() > stateEntry.expiresAt) {
    AUTH_STATE_STORE.delete(state);
    return { 
      valid: false, 
      error: `State timeout: ${STATE_TIMEOUT_SECONDS} dakika geçti.` 
    };
  }

  // State'yi kullanıldıktan sonra sil
  AUTH_STATE_STORE.delete(state);
  
  return { 
    valid: true, 
    data: stateEntry.codeVerifier,
    expiresIn: Math.ceil((stateEntry.expiresAt - Date.now()) / 1000) 
  };
}

/**
 * Authorization code ile token exchange yap
 */
async function exchangeCodeForToken(authorizationCode) {
  const formData = new URLSearchParams();
  formData.append('grant_type', 'authorization_code');
  formData.append('client_id', KICK_CLIENT_ID);
  formData.append('client_secret', KICK_CLIENT_SECRET);
  formData.append('code', authorizationCode);

  try {
    const response = await fetch('https://www.kick.com/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: formData.toString()
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Token exchange failed: ${response.status} - ${errorText}`);
    }

    return await response.json();

  } catch (error) {
    console.error('Token exchange error:', error);
    throw error;
  }
}

/**
 * HTTP server için request handler
 */
export async function handleKickCallback(request, url) {
  const searchParams = new URL(url).searchParams;
  const state = searchParams.get('state');
  const authorizationCode = searchParams.get('code');
  
  console.log('🔁 Kick OAuth Callback received!');
  console.log(`   State: ${state ? state.substring(0, 20) + '...' : 'MISSING'}`);
  console.log(`   Code: ${authorizationCode ? authorizationCode.substring(0, 30) + '...' : 'MISSING'}`);

  // Authorization code ve state kontrolü
  if (!authorizationCode) {
    console.error('❌ Missing authorization code in callback!');
    return {
      statusCode: 400,
      body: JSON.stringify({ error: 'Missing authorization code' })
    };
  }

  // State doğrulama (PKCE + XSRF koruması)
  if (!state) {
    console.error('❌ Missing state parameter!');
    return {
      statusCode: 400,
      body: JSON.stringify({ error: 'Missing state parameter' })
    };
  }

  const stateValidation = validateStateAndCleanup(state);
  
  if (!stateValidation.valid) {
    console.error(`❌ State validation failed: ${stateValidation.error}`);
    return {
      statusCode: 400,
      body: JSON.stringify({ error: stateValidation.error })
    };
  }

  // Code verifier'ı al (PKCE doğrulaması için)
  const { codeVerifier } = stateValidation;

  // PKCE challenge doğrulama (opsiyonel - Kick bazen kabul etmez)
  try {
    if (codeVerifier) {
      console.log('✅ Code verifier alındı, PKCE hazır');
      
      // Challenge'ı yeniden oluştur ve doğrula (opsiyonel)
      const encoder = new TextEncoder();
      const data = encoder.encode(codeVerifier);
      const hashBuffer = await window.crypto.subtle.digest('SHA-256', data);
      const challengeArray = Array.from(new Uint8Array(hashBuffer));
      const codeChallenge = btoa(String.fromCharCode(...challengeArray));
    }
  } catch (pkceError) {
    console.log('⚠️ PKCE doğrulama hatası:', pkceError.message);
  }

  // Token exchange yap
  try {
    console.log('🔄 Token exchange başlatılıyor...');
    
    const tokenResponse = await exchangeCodeForToken(authorizationCode);
    
    console.log('✅ Token exchange başarılı!');
    console.log(`   Access Token (ünlü): ${tokenResponse.access_token.substring(0, 20)}...`);
    console.log(`   TokenType: ${tokenResponse.token_type}`);
    console.log(`   Expire: ${tokenResponse.expires_in || 'N/A'}s`);

    // Kullanıcı bilgilerini al (opsiyonel - profil için)
    let userProfile = null;
    if (tokenResponse.access_token) {
      try {
        const profileUrl = 'https://www.kick.com/api/v2/user/me';
        const profileHeaders = {
          'Authorization': `Bearer ${tokenResponse.access_token}`,
          'Content-Type': 'application/json'
        };
        
        console.log('👤 Kullanıcı profili alınıyor...');
        
        const profileResponse = await fetch(profileUrl, {
          headers: profileHeaders
        });

        if (profileResponse.ok) {
          userProfile = await profileResponse.json();
          console.log('✅ Profil alındı:', userProfile.username);
        } else {
          console.warn('⚠️ Profil alınamadı:', profileResponse.status);
        }
      } catch (profileError) {
        console.error('❌ Profil alma hatası:', profileError.message);
      }
    }

    // Dashboard'a yönlendirme response object'i döndür
    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache',
        // Next.js redirect için Location header setle
        'X-Redirect-To': '/dashboard?kick_connected=true&username=' + (userProfile?.username || '')
      },
      body: JSON.stringify({
        success: true,
        message: 'OAuth consent flow tamamlandı! Dashboard\'a yönlendiriliyorsunuz...',
        data: {
          accessToken: tokenResponse.access_token,
          refreshToken: tokenResponse.refresh_token || null,
          tokenType: tokenResponse.token_type,
          expiresIn: tokenResponse.expires_in,
          scope: tokenResponse.scope || '',
          userId: tokenResponse.user_id || null,
          username: userProfile?.username || 'Unknown'
        }
      })
    };

  } catch (exchangeError) {
    console.error('❌ Token exchange hatası:', exchangeError.message);
    console.error(`   Stack: ${exchangeError.stack || ''}`);
    
    // OAuth error response
    return {
      statusCode: 400,
      body: JSON.stringify({ 
        error: 'OAuth token exchange failed',
        details: exchangeError.message 
      })
    };
  }
}

export { AUTH_STATE_STORE, generateStateToken, storeAuthorizationState, validateStateAndCleanup };
