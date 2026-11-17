# Clipper

Turkish landing page for Clipper, a live-stream clipping bot for Kick, Twitch, and YouTube.

The streamer chooses who may type `!clip`: specific assigned people, or everyone in chat. A valid command makes one clip of 5 minutes, 2.5 minutes before the command and 2.5 minutes after it. The bot posts a download link on this site's own origin. The file can be downloaded for 30 minutes, then it is deleted.

There is no Kick or Twitch OAuth app and no live chat. Connecting a channel stores the name in the browser only. The demo control sends `!clip` as a chosen user. The Vite dev and preview servers store the clip file and serve it from `/clips/<id>`.

GitHub Actions publishes the static site from `cursor/clip-link-behavior-7556` to GitHub Pages. Connect and assign stay in the browser. When that host has no clip server, a service worker keeps the download on the same origin for 30 minutes in the browser that created it. Opening the link on another device does not find the file. `npm run dev` still uses the Node server.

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
