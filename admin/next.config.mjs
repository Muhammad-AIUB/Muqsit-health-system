/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Linting is `npm run lint`, never part of `next build`. Once a config exists
  // `next build` would lint too, and the build runs ON THE VPS after it has
  // emptied `.next`: a style error would then leave the live app with no pages
  // (docs/rules/deploy-and-ops.md). Type errors still stop the build.
  eslint: { ignoreDuringBuilds: true },
  // `next dev` draws a floating "Open Next.js Dev Tools" button over the page: on a
  // screen doctors work on it covers what is under it, and the browser journeys
  // pressed it for the app's own "Open". Errors are still shown. Dev only.
  devIndicators: false,
  // This app's own folder. Left out, Next 15 takes the topmost folder with a
  // package-lock.json for the root — the repository, or whatever is above it.
  outputFileTracingRoot: process.cwd(),
  // ⚠️ The image optimizer is OFF — a security setting (2026-10-16). This app
  // uses no `next/image`, and `/_next/image` on Next 14 carried advisories with
  // no 14.x fix (GHSA-2xp9-vwfh-vxw4, critical; GHSA-h64f-5h5j-jqjh;
  // GHSA-3x4c-7xq6-9pq8). Fixed in the installed 15.5; kept,
  // because nothing uses the endpoint: it answers 404. Same
  // setting and reasons as client/next.config.mjs; pinned by the client's
  // src/lib/imageOptimizerOff.test.ts.
  images: { unoptimized: true },
  poweredByHeader: false,
  // Self-hosted font files never change under the same path (the folder name
  // carries the version), so browsers may keep them for a year.
  async headers() {
    return [
      // Every page: no other site may show this app inside a frame (clickjacking: an
      // invisible copy laid under a button of theirs), no guessing of file types, and
      // HTTPS only from the second visit on (browsers ignore that one on localhost).
      // The print sheets are frames the app writes itself (about:blank), which these
      // do not reach. The API sets its own (server/src/app.setup.ts). Same list in
      // client/ and admin/; pinned by the client's src/lib/securityHeaders.test.ts.
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Strict-Transport-Security', value: 'max-age=15552000' },
        ],
      },
      {
        source: '/fonts/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ];
  },
};

export default nextConfig;
