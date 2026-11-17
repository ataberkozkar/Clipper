# Clipper

Turkish landing page for Clipper, a live-stream clipping bot for Kick, Twitch, and YouTube.

A person creates an account by signing in with Google, then connects Kick and/or Twitch. Each connection is that platform's OAuth login: the channel owner approves it with their own Kick or Twitch account. The channel shown on the page is the login from the OAuth profile. A typed channel name is not a connection.

The streamer chooses who may type `!clip`: specific assigned people, or everyone in chat. A valid command makes one clip of 5 minutes, 2.5 minutes before the command and 2.5 minutes after it. The bot posts a download link on this site's own origin. The file can be downloaded for 30 minutes, then it is deleted.

After Kick OAuth, the server subscribes to `chat.message.sent` with that user's token. Kick delivers those events only to the public webhook URL saved on the Kick app; this server receives them at `{origin}/api/kick/events`. Localhost alone does not receive live chat. A typed channel name does not start the listener. An allowed `!clip` stores a file and the bot posts the same-origin link with `POST /public/v1/chat`. A refused user gets a refusal with no link and no file. The dev server accepts only `localhost` and `127.0.0.1`, which is also the origin stored for that link.

Kick's public API does not supply the previous 2.5 minutes of video. `GET /public/v1/users/livestreams` returns metadata such as title and viewer count. There is no clip, VOD, or playback endpoint. The channel `stream.url` field is an RTMPS ingest address, and this app does not request `streamkey:read`. The download stays a text file. It says that no video was captured, and it says that the past 2.5 minutes were not returned. It is deleted 30 minutes after creation. Twitch chat is still not connected.

The dev server reads OAuth client credentials from the environment. Do not commit them.

- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
- `KICK_CLIENT_ID` and `KICK_CLIENT_SECRET` — scopes `user:read`, `channel:read`, `chat:write`, and `events:subscribe`. The Kick access token stays in server memory and is not sent to the browser.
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
