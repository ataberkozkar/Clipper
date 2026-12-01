export default function RootLayout({ children }) {
  return (
    <html lang="tr">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Clipper</title>
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/assets/icon-192.png" />
        <meta name="theme-color" content="#ffffff" />
      </head>
      <body>
        {children}
        {/* Load CSS and JS assets */}
        <link rel="stylesheet" href="/assets/main-BylCFBQq.css" />
        <script src="/assets/main-eSMyaXRt.js" defer></script>
      </body>
    </html>
  );
}
