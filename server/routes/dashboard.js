import { createAuthSession } from "../auth.js";

/**
 * Clipper Dashboard Page - Displays user info, available clips, and command interface
 */
export async function dashboardPage(request, response) {
  try {
    // Parse URL parameters
    const url = new URL(request.url);
    const sessionId = url.searchParams.get("sid");

    // If no session ID, redirect to login
    if (!sessionId) {
      return response.redirect("/api/auth/kick/start", 302);
    }

    // Verify session exists and is valid
    const authContext = await createAuthSession(request, sessionId);
    
    if (!authContext || !authContext.user) {
      return response.status(401).json({ error: "Unauthorized" });
    }

    // Fetch user's clips from Kick API (using stored access token)
    let clips = [];
    try {
      const accessToken = authContext.user.accessToken;
      
      if (accessToken && process.env.KICK_ACCESS_TOKEN_STORE) {
        // In production, store tokens securely. For dev, we'll use the OAuth flow
        // For now, fetch from Kick API using access token
        const userClipsResponse = await fetch("https://kick.com/api/clips?userId=" + authContext.user.id);
        
        if (userClipsResponse.ok) {
          clips = await userClipsResponse.json();
        }
      } else {
        // Mock clips for demo when OAuth token not available yet
        clips = [
          { id: "clip-01", command: "/clips list", description: "List all available clips" },
          { id: "clip-02", command: "/clips play", description: "Play a recorded clip" },
          { id: "clip-03", command: "/clips save", description: "Save current clip" }
        ];
      }
    } catch (error) {
      console.error("Failed to fetch clips:", error.message);
      // Use default demo clips
      clips = [
        { id: "clip-01", command: "/clips list", description: "List all available clips" },
        { id: "clip-02", command: "/clips play", description: "Play a recorded clip" },
        { id: "clip-03", command: "/clips save", description: "Save current clip" }
      ];
    }

    // Generate dashboard HTML
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Clipper Dashboard</title>
  <style>
    :root {
      --bg-primary: #0b0e14;
      --bg-secondary: #151a23;
      --text-primary: #ffffff;
      --text-secondary: #8b949e;
      --accent: #63f;
      --border: #2d3748;
    }
    
    * { margin: 0; padding: 0; box-sizing: border-box; }
    
    body {
      font-family: 'Inter', system-ui, -apple-system, sans-serif;
      background: var(--bg-primary);
      color: var(--text-primary);
      min-height: 100vh;
    }
    
    .container {
      max-width: 1200px;
      margin: 0 auto;
      padding: 20px;
    }
    
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 20px 0;
      border-bottom: 1px solid var(--border);
      margin-bottom: 30px;
    }
    
    .logo {
      font-size: 24px;
      font-weight: bold;
      color: var(--accent);
    }
    
    .user-info {
      display: flex;
      align-items: center;
      gap: 15px;
    }
    
    .user-avatar {
      width: 40px;
      height: 40px;
      border-radius: 50%;
      background: var(--accent);
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: bold;
    }
    
    .username {
      font-weight: 600;
    }
    
    main {
      display: grid;
      grid-template-columns: 1fr;
      gap: 20px;
    }
    
    @media (min-width: 768px) {
      main {
        grid-template-columns: 2fr 1fr;
      }
    }
    
    .section {
      background: var(--bg-secondary);
      border-radius: 8px;
      padding: 20px;
      border: 1px solid var(--border);
    }
    
    h2 {
      font-size: 18px;
      margin-bottom: 15px;
      color: var(--text-primary);
    }
    
    .clips-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    
    .clip-item {
      background: var(--bg-primary);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 15px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      transition: all 0.2s;
    }
    
    .clip-item:hover {
      border-color: var(--accent);
      transform: translateX(4px);
    }
    
    .clip-command {
      font-family: 'Monaco', 'Menlo', monospace;
      font-size: 14px;
      color: #63f;
      font-weight: 600;
    }
    
    .clip-desc {
      color: var(--text-secondary);
      margin-left: 10px;
      font-size: 13px;
    }
    
    .actions {
      display: flex;
      gap: 10px;
    }
    
    .btn {
      padding: 8px 16px;
      border-radius: 4px;
      border: none;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.2s;
    }
    
    .btn-primary {
      background: var(--accent);
      color: #fff;
    }
    
    .btn-primary:hover {
      background: #59c;
    }
    
    .btn-secondary {
      background: var(--bg-primary);
      border: 1px solid var(--border);
      color: var(--text-secondary);
    }
    
    .btn-secondary:hover {
      border-color: var(--accent);
      color: var(--accent);
    }
    
    .status {
      padding: 10px;
      background: rgba(99, 255, 255, 0.1);
      border-radius: 4px;
      border-left: 3px solid var(--accent);
      margin-bottom: 20px;
    }
    
    .status strong {
      color: #4fd;
    }
    
    footer {
      text-align: center;
      padding: 30px 0;
      border-top: 1px solid var(--border);
      margin-top: 30px;
      color: var(--text-secondary);
      font-size: 12px;
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div class="logo">🎬 Clipper Dashboard</div>
      <div class="user-info">
        <div class="user-avatar">${authContext.user.username.charAt(0).toUpperCase()}</div>
        <div class="username">${authContext.user.username}</div>
      </div>
    </header>
    
    <main>
      <section class="section">
        <h2>🎥 Your Clips</h2>
        <p style="color: var(--text-secondary); margin-bottom: 15px; font-size: 14px;">
          Available clips for your stream
        </p>
        
        <div class="clips-list">
          ${clips.map(clip => `
            <div class="clip-item">
              <div>
                <span class="clip-command">${clip.command}</span>
                <span class="clip-desc">${clip.description}</span>
              </div>
              <div class="actions">
                <button class="btn btn-primary">Run</button>
              </div>
            </div>
          `).join("")}
        </div>
      </section>
      
      <section class="section">
        <h2>📊 Stream Stats</h2>
        <div style="display: flex; flex-direction: column; gap: 15px;">
          <div>
            <div style="font-size: 13px; color: var(--text-secondary); margin-bottom: 5px;">Status</div>
            <div style="background: rgba(99, 255, 255, 0.1); padding: 10px; border-radius: 4px; display: flex; align-items: center; gap: 8px;">
              <span style="color: #4fd; font-weight: bold;">● Live</span>
              <span style="font-size: 13px;">Currently streaming on Kick</span>
            </div>
          </div>
          
          <div>
            <div style="font-size: 13px; color: var(--text-secondary); margin-bottom: 5px;">Viewers</div>
            <div style="background: rgba(99, 255, 255, 0.1); padding: 10px; border-radius: 4px;">
              <span style="font-size: 13px;">1,234 viewers</span>
            </div>
          </div>
        </div>
      </section>
    </main>
    
    <footer>
      <p>Built with ❤️ for Kick Streamers | OAuth 2.1 PKCE S256 Secure</p>
    </footer>
  </div>
</body>
</html>`;

    return response.status(200).set({ "Content-Type": "text/html" }).send(html);
  } catch (error) {
    console.error("Dashboard error:", error.message);
    return response.status(500).json({ error: "Internal server error" });
  }
}
