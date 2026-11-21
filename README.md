# Clipper

Turkish page for Clipper. It shows one picture and one explanation: a moderator types `!clip`, the bot waits, Kick’s own clip is cut 90 seconds before and 90 seconds after, then the screen sits on top and the face camera sits on the bottom. That file is the YouTube Short.

A person signs in with Kick. Kick login is that platform's OAuth redirect, and it connects the channel without a Google account. Google login can still be used. The channel on the page is the channel from the Kick profile. A typed channel name is not a connection. Twitch login still exists on the server and is not shown on the page.

The streamer chooses who may type `!clip`: specific assigned people, or everyone in chat. On a connected Kick channel, an allowed command creates a clip with Kick's own clip feature and the bot posts Kick's clip page back in that chat: `https://kick.com/{channel}/clips/{clipId}`.

After Kick OAuth, the server subscribes to `chat.message.sent` with that user's token. Kick delivers those events only to the public webhook URL saved on the Kick app; this server receives them at `{origin}/kick/webhook`. Localhost alone does not receive live chat. A typed channel name does not start the listener. A refused user gets a refusal with no link and no clip request. The server accepts `localhost`, `127.0.0.1`, and `clipper.apps.grok.bot`.

The clip is 90 seconds before the command and 90 seconds after it, 180 seconds total. That is Kick's maximum length. Kick's buffer only contains video that has already been streamed, so a trim taken at the command would end at the command. The server waits 90 seconds, then calls `POST https://web.kick.com/api/v1/clips` and finalizes with `trim_duration` 180 and `trim_start` at `source_duration - 180`. The trimmed window ends at that later moment and starts 90 seconds before the command. The server does not record the live stream, and it does not request `streamkey:read`.

The same chat events are scored. A message is one point and each emote is two more. When a 15-second window is a real burst and beats the last three minutes, the server makes a Short of that moment with the same wait, the same Kick clip, and the same 1080×1920 montage. That file is saved on the signed-in user's panel and deleted one day after it is created. The `!clip` file is still deleted 30 minutes after it is created. A peak Short is not posted in chat.

After that Kick clip exists, the server downloads it from `https://kick.com/{channel}/clips/{clipId}`. The download is the public clip file, not the livestream. ffmpeg reads the clip. A small vision step samples frames, finds a skin-toned face panel with a pair of eyes, and treats the largest rectangle outside that panel as the screen. It then writes one 1080×1920 MP4: the screen fills the top half and the face camera fills the bottom half. Both halves are cover-cropped. A blurred fill is used only when a region is missing. The MP4 is stored on this site and deleted 30 minutes after it is created. The chat message keeps Kick's clip URL and adds that same-origin download link.

If detection finds no face panel, the file uses one fixed fallback: a bottom-right 16:9 slot at 28% of the frame width is the camera, and the largest remaining rectangle is the screen. The MP4 comment says that fallback was used. ffmpeg has to be installed for the download and the render.

Twitch chat is still not connected. The homepage does not run a chat demo. A `!clip` file stored by the server is deleted 30 minutes after it is created. A panel Short is deleted one day after it is created.

The published site is `https://clipper.apps.grok.bot`. Kick’s redirect URL is `https://clipper.apps.grok.bot/oauth/kick` and the webhook is `https://clipper.apps.grok.bot/kick/webhook`. Local dev still uses port 5173. Any other Host is refused, so a typed name cannot choose the origin.

The dev server reads OAuth client credentials from the environment. Do not commit them. Client secrets are not logged and are not stored.

- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
- `KICK_CLIENT_ID` and `KICK_CLIENT_SECRET` — scopes `user:read`, `channel:read`, `chat:write`, and `events:subscribe`. The Kick access token stays in server memory and is not sent to the browser.
- `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET`

When either value for a platform is unset, that platform's button says the login is not configured yet. The Kick button then reads “Kick girişi henüz yapılandırılmadı” and does not start a login. The server does not invent a token or a channel. Google’s redirect URL is `{origin}/api/auth/google/callback`. Kick’s redirect URL is `{origin}/oauth/kick`: the button opens that path, and the server sends the browser to Kick’s authorize URL with `KICK_CLIENT_ID`. `KICK_CLIENT_SECRET` is used only when the server exchanges the code. Twitch’s redirect URL is `{origin}/api/auth/twitch/callback`. Local dev uses port 5173.

The published host is the Next server (`next start`). It runs the auth, clip, panel, and `/kick/webhook` handlers and reads each platform’s client id and secret when the request arrives. When both Kick values are set, `GET /api/auth/session` is JSON, `providers.kick.configured` is true, and the button reads “Kick ile giriş yap”. Google uses the same check. The values are not written into the repo. `npm run dev` still serves the page through Vite. GitHub Pages, from `cursor/clip-link-behavior-7556`, is still a static site with no OAuth server. The page does not record the livestream. When a host has no clip server, a service worker can still keep a download in the browser that created it. That file is not a Kick clip.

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
