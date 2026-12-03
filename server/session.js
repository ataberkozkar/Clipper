// Simple in-memory session store for OAuth state management
const sessions = new Map();

/**
 * Store a session (e.g., save code verifier and state)
 */
function store(sessionId, data) {
  try {
    sessions.set(sessionId, data);
    console.log(`✅ Session stored: ${sessionId}`);
    return { success: true, sessionId };
  } catch (error) {
    console.error('❌ Session store error:', error.message);
    return { success: false, error: error.message };
  }
}

/**
 * Retrieve a session by ID
 */
function get(sessionId) {
  try {
    const data = sessions.get(sessionId);
    if (data) {
      console.log(`✅ Session retrieved: ${sessionId}`);
      return data;
    }
    console.log(`⚠️ Session not found: ${sessionId}`);
    return null;
  } catch (error) {
    console.error('❌ Session get error:', error.message);
    return null;
  }
}

/**
 * Save a session by code verifier (for PKCE flow)
 */
function saveByVerifier(codeVerifier, data) {
  try {
    // Find session by code verifier stored in state
    const sessionId = Array.from(sessions.keys()).find(key => {
      const sessionData = sessions.get(key);
      return sessionData && sessionData.codeChallenge === codeVerifier;
    });

    if (sessionId) {
      sessions.set(sessionId, data);
      console.log(`✅ Session saved by verifier: ${codeVerifier.substring(0, 10)}...`);
      return { success: true, sessionId };
    }
    
    console.warn('⚠️ No matching session found for verifier');
    return { success: false, error: 'No matching session' };
  } catch (error) {
    console.error('❌ Session save error:', error.message);
    return { success: false, error: error.message };
  }
}

/**
 * Delete a session (cleanup after successful OAuth flow)
 */
function deleteSession(sessionId) {
  try {
    const deleted = sessions.delete(sessionId);
    if (deleted) {
      console.log(`✅ Session deleted: ${sessionId}`);
    }
    return deleted;
  } catch (error) {
    console.error('❌ Session delete error:', error.message);
    return false;
  }
}

/**
 * Check if a session exists
 */
function has(sessionId) {
  return sessions.has(sessionId);
}

/**
 * Get all active sessions (for debugging)
 */
function getAll() {
  const copy = new Map(sessions);
  console.log(`🔍 Active sessions: ${copy.size}`);
  return copy;
}

export default {
  store,
  get,
  saveByVerifier,
  deleteSession,
  has,
  getAll
};
