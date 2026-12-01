export default function RootLayout({ children }) {
  return (
    <html lang="tr">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Clipper</title>
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />

        <meta name="theme-color" content="#ffffff" />
        {/* Styles */}
      </head>
      <body>
        {children}
      </body>
    </html>
  );
}
