// Main router for serving routes to Express/Vite server
import { store, get, saveByVerifier, deleteSession } from '../session.js';
import dashboard from './dashboard.js';
import clips from './clips.js';
import authHttp from './auth-http.js';

const { createAuthSession } = await import('../auth.js');

export default {
  /**
   * Dashboard route - Shows user's clipper dashboard
   */
  dashboard: (req, res, next) => dashboard(req, res, next),

  /**
   * Clips API endpoint - GET /api/clips
   */
  clips: (req, res, next) => clips(req, res, next),

  /**
   * OAuth HTTP handlers (Kick auth flow)
   */
  authHttp: (req, res, next) => authHttp(req, res, next),

  /**
   * Health check endpoint
   */
  health: (request, response) => {
    return response.json({
      status: "ok",
      timestamp: new Date().toISOString(),
      uptime: process.uptime()
    });
  }
};
