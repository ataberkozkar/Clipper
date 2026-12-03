import { createAuthSession } from "../auth.js";
import { exchangeTokenForUser, fetchKickUserInfo } from "../oauth/kick.js";

/**
 * Kick OAuth Authorization Start Endpoint
 * Starts the PKCE flow and redirects to Kick authorization
 */
async function kickStart(request, response) {
  try {
    const state = Math.random().toString(36).substring(2);
    
    // Generate PKCE code challenge using btoa()
    const codeVerifier = crypto.getRandomValues(new Uint32Array(1))[0].toString();
    const codeChallenge = btoa(codeVerifier)
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/-/g, '.') || codeVerifier; // Fallback to simple encoding

    // Create authorization URL with PKCE parameters
    const authUrl = new URL("https://kick.com/oauth/authorize");
    authUrl.searchParams.set("client_id", process.env.KICK_CLIENT_ID);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "user:read clips:read stream:read webhook:write");
    authUrl.searchParams.set("redirect_uri", process.env.KICK_REDIRECT_URI || "https://clipper.apps.grok.bot/oauth/kick");
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", state);

    // Store session for callback verification (in production, use a proper store)
    const sessionId = `kick_auth_${Date.now()}_${Math.random().toString(36).substring(2)}`;
    
    // Save session to memory/redis for callback verification
    // In production: use Redis or database
    await fetch(`http://127.0.0.1:5173/session/store`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: sessionId,
        code_verifier: codeVerifier,
        state: state,
        expires_at: Date.now() + 600000 // 10 minutes
      })
    });

    return response.redirect(authUrl.toString(), 302);
    
  } catch (error) {
    console.error("Kick start error:", error.message);
    return response.status(500).json({ error: "Failed to start OAuth flow" });
  }
}

/**
 * Kick OAuth Callback Handler
 * Handles the callback from Kick after authorization
 */
export async function kickCallback(request, response) {
  try {
    const url = new URL(request.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    
    if (!code || !state) {
      console.log("Missing code or state parameter");
      return response.status(400).json({ error: "Invalid callback parameters" });
    }

    // Retrieve session from storage to get code_verifier
    const sessionStoreUrl = `http://127.0.0.1:5173/session/get?id=${state}`;
    const sessionResponse = await fetch(sessionStoreUrl);
    
    if (!sessionResponse.ok) {
      console.error("Session not found for state:", state);
      return response.redirect(`${process.env.FRONTEND_URL || "http://localhost:5173"}/?error=state_expired`);
    }

    const sessionData = await sessionResponse.json();
    
    if (!sessionData.code_verifier) {
      console.error("No code verifier found for state:", state);
      return response.redirect(`${process.env.FRONTEND_URL || "http://localhost:5173"}/?error=invalid_state`);
    }

    // Exchange authorization code for access token
    const tokenExchangeUrl = new URL("https://kick.com/oauth/token");
    tokenExchangeUrl.searchParams.set("grant_type", "authorization_code");
    tokenExchangeUrl.searchParams.set("code", code);
    tokenExchangeUrl.searchParams.set("client_id", process.env.KICK_CLIENT_ID);
    tokenExchangeUrl.searchParams.set("client_secret", process.env.KICK_CLIENT_SECRET);
    tokenExchangeUrl.searchParams.set("redirect_uri", process.env.KICK_REDIRECT_URI || "https://clipper.apps.grok.bot/oauth/kick");

    const tokenResponse = await fetch(tokenExchangeUrl.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: code,
        client_id: process.env.KICK_CLIENT_ID,
        client_secret: process.env.KICK_CLIENT_SECRET,
        redirect_uri: process.env.KICK_REDIRECT_URI || "https://clipper.apps.grok.bot/oauth/kick"
      })
    });

    if (!tokenResponse.ok) {
      const error = await tokenResponse.json();
      console.error("Token exchange failed:", error);
      return response.redirect(`${process.env.FRONTEND_URL || "http://localhost:5173"}/?error=${error.error}`);
    }

    const tokenData = await tokenResponse.json();
    
    // Fetch user info from Kick API
    const userInfoUrl = new URL(`https://kick.com/api/user`);
    userInfoUrl.searchParams.set("client_id", process.env.KICK_CLIENT_ID);
    userInfoUrl.searchParams.set("bearer_token", tokenData.access_token);

    const userInfoResponse = await fetch(userInfoUrl.toString());
    
    if (!userInfoResponse.ok) {
      console.error("Failed to fetch user info:", userInfoResponse.status);
      return response.redirect(`${process.env.FRONTEND_URL || "http://localhost:5173"}/?error=user_info_failed`);
    }

    const userInfo = await userInfoResponse.json();

    // Create auth session with token and user info
    const authSession = {
      id: state,
      user: userInfo.data,
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token || null,
      expiresIn: tokenData.expires_in || 3600,
      tokenType: tokenData.token_type || "Bearer"
    };

    // Store session securely (in production, use a proper secure store)
    await fetch(`http://127.0.0.1:5173/session/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: state,
        data: authSession
      })
    });

    // Redirect to dashboard with session ID
    return response.redirect(
      `${process.env.FRONTEND_URL || "http://localhost:5173"}/dashboard?sid=${state}&redirect=success`,
      302
    );

  } catch (error) {
    console.error("Kick callback error:", error.message);
    return response.status(500).json({ error: "Callback processing failed" });
  }
}

/**
 * Webhook Handler for Kick Events
 */
async function kickWebhook(request, response) {
  try {
    const requestBody = await request.text();
    
    if (!requestBody) {
      return response.status(400).json({ error: "Empty body" });
    }

    // Verify webhook signature in production
    // For now, accept all webhooks
    console.log("Received Kick webhook:", requestBody.substring(0, 200));

    // Process webhook event
    const eventData = JSON.parse(requestBody);
    
    // In production: validate signature using shared secret
    const signatureHeader = request.headers.get("x-signature") || "";
    
    // Log and process event
    console.log(`Webhook event: ${eventData.type}`);
    
    return response.status(200).json({ success: true });

  } catch (error) {
    console.error("Webhook error:", error.message);
    return response.status(400).json({ error: "Invalid webhook payload" });
  }
}
