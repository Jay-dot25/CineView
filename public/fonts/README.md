# Fonts

IBM Plex Sans (400, 500, 600, 700) and IBM Plex Mono (400, 500, 600), subset to
Latin, copied from the `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono`
packages and self-hosted here.

They are served from this directory rather than from a CDN because:

- the app makes no third-party request for type, which the privacy notice states;
- the `/embed` route runs inside a Chrome extension overlay, where an external
  font request would be an extra permission to justify;
- the Google Fonts CDN is not reachable from the build sandbox, so a
  `next/font/google` import fails the production build outright.

`@font-face` declarations live in `src/app/globals.css`. Total weight: 148 KB.
