/**
 * Kick OAuth Shared State Store
 * 
 * Kick OAuth 2.1 spec'inde state parametresi XSRF koruması için ZORUNLUDUR.
 * Bu dosya state ve code_verifier'ların saklandığı in-memory store'u sağlar.
 * 
 * Production için Redis veya database kullanılmalıdır.
 */

// İn-memory state store - state ve code_verifier'ları saklar
export const AUTH_STATE_STORE = new Map();

/**
 * Timeout süresi (1 saat)
 * OAuth flow 1 saatten uzun sürerse token alınamaz
 */
export const STATE_TIMEOUT_MS = 60 * 60 * 1000;

/**
 * State'yi cache'e kaydet
 * @param {string} state - XSRF koruması için random string
 * @param {object} data - code_verifier ve metadata
 */
export function saveState(state, codeVerifier) {
  const now = Date.now();
  AUTH_STATE_STORE.set(state, {
    codeVerifier,
    createdAt: now,
    expiresAt: now + STATE_TIMEOUT_MS
  });
}

/**
 * State'i al ve doğrula
 * @param {string} state - Gelen state parametresi
 * @returns {{ state: string|null, codeVerifier: string }}
 */
export function getState(state) {
  const storedData = AUTH_STATE_STORE.get(state);
  
  // Süresi dolmuş state'leri temizle
  if (storedData && storedData.expiresAt < Date.now()) {
    AUTH_STATE_STORE.delete(state);
    return null;
  }
  
  return storedData || null;
}

/**
 * Süresi dolmuş state'leri temizle
 */
export function cleanupExpiredStates() {
  const now = Date.now();
  for (const [state, { createdAt }] of AUTH_STATE_STORE.entries()) {
    if (now - createdAt > STATE_TIMEOUT_MS) {
      AUTH_STATE_STORE.delete(state);
    }
  }
}
