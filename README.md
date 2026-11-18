# Clipper

Turkish landing page for Clipper, a live-stream clipping bot for Kick, Twitch, and YouTube.

A person creates an account by signing in with Google, then connects Kick and/or Twitch. Each connection is that platform's OAuth login: the channel owner approves it with their own Kick or Twitch account. The channel shown on the page is the login from the OAuth profile. A typed channel name is not a connection.

The streamer chooses who may type `!clip`: specific assigned people, or everyone in chat. On a connected Kick channel, an allowed command creates a clip with Kick's own clip feature and the bot posts Kick's clip page back in that chat: `https://kick.com/{channel}/clips/{clipId}`.

After Kick OAuth, the server subscribes to `chat.message.sent` with that user's token. Kick delivers those events only to the public webhook URL saved on the Kick app; this server receives them at `{origin}/api/kick/events`. Localhost alone does not receive live chat. A typed channel name does not start the listener. A refused user gets a refusal with no link and no clip request. The dev server accepts only `localhost` and `127.0.0.1`.

The clip is 90 seconds before the command and 90 seconds after it, 180 seconds total. That is Kick's maximum length. Kick's buffer only contains video that has already been streamed, so a trim taken at the command would end at the command. The server waits 90 seconds, then calls `POST https://web.kick.com/api/v1/clips` and finalizes with `trim_duration` 180 and `trim_start` at `source_duration - 180`. The trimmed window ends at that later moment and starts 90 seconds before the command. The server does not record the live stream, and it does not request `streamkey:read`.

After that Kick clip exists, the server downloads it from `https://kick.com/{channel}/clips/{clipId}`. The download is the public clip file, not the livestream. ffmpeg reads the clip. A small vision step samples frames, finds a skin-toned face panel with a pair of eyes, and treats the largest rectangle outside that panel as the screen. It then writes one 1080×1920 MP4: the screen fills the top half and the face camera fills the bottom half. Both halves are cover-cropped. A blurred fill is used only when a region is missing. The MP4 is stored on this site and deleted 30 minutes after it is created. The chat message keeps Kick's clip URL and adds that same-origin download link.

If detection finds no face panel, the file uses one fixed fallback: a bottom-right 16:9 slot at 28% of the frame width is the camera, and the largest remaining rectangle is the screen. The MP4 comment says that fallback was used. ffmpeg has to be installed for the download and the render.

Twitch chat is still not connected. The page demo on this site still stores a text file for 30 minutes. That file is not the edited video.

The dev server reads OAuth client credentials from the environment. Do not commit them.

- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
- `KICK_CLIENT_ID` and `KICK_CLIENT_SECRET` — scopes `user:read`, `channel:read`, `chat:write`, and `events:subscribe`. The Kick access token stays in server memory and is not sent to the browser.
- `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET`

When either value for a platform is unset, that platform's button says the login is not configured yet. The server does not invent a token or a channel. Redirect URLs are `{origin}/api/auth/google/callback`, `{origin}/api/auth/kick/callback`, and `{origin}/api/auth/twitch/callback`. Local dev uses port 5173.

GitHub Actions publishes the static site from `cursor/clip-link-behavior-7556` to GitHub Pages. That host has no OAuth server and no client secrets, so the connect buttons stay unconfigured there. `npm run dev` serves the OAuth routes, the Kick chat listener, and the page-demo file. When a host has no clip server, a service worker can still keep a download in the browser that created it. That file is the page demo, not a Kick clip.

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
