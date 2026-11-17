# Clipper

Turkish landing page for Clipper, a live-stream clipping bot for Kick, Twitch, and YouTube.

A person creates an account by signing in with Google, then connects Kick and/or Twitch. Each connection is that platform's OAuth login: the channel owner approves it with their own Kick or Twitch account. The channel shown on the page is the login from the OAuth profile. A typed channel name is not a connection.

The streamer chooses who may type `!clip`: specific assigned people, or everyone in chat. A valid command makes one clip of 5 minutes, 2.5 minutes before the command and 2.5 minutes after it. The bot posts a download link on this site's own origin. The file can be downloaded for 30 minutes, then it is deleted.

There is no live chat and no stream recording. The download is a text file. It says that no Kick or Twitch video was captured.

The dev server reads OAuth client credentials from the environment. Do not commit them.

- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
- `KICK_CLIENT_ID` and `KICK_CLIENT_SECRET`
- `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET`

When either value for a platform is unset, that platform's button says the login is not configured yet. The server does not invent a token or a channel. Redirect URLs are `{origin}/api/auth/google/callback`, `{origin}/api/auth/kick/callback`, and `{origin}/api/auth/twitch/callback`. Local dev uses port 5173.

GitHub Actions publishes the static site from `cursor/clip-link-behavior-7556` to GitHub Pages. That host has no OAuth server and no client secrets, so the connect buttons stay unconfigured there. `npm run dev` serves the OAuth routes and the clip file. When a host has no clip server, a service worker can still keep a download in the browser that created it. That file is the same text placeholder.

## Develop

```bash
npm install
npm run dev
npm test
```

## Build

```bash
npm run build
npm run preview
```
