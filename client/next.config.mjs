import path from 'node:path';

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
  // `next dev` and `next build` share `.next`, and running the build while the
  // dev server is up kills it with `EPERM ... .next\trace`, leaving the dev
  // server serving a half-written tree (see client/CLAUDE.md). Setting
  // NEXT_DIST_DIR builds into a separate directory instead, so a production
  // build can be verified without stopping anyone's dev server:
  //   NEXT_DIST_DIR=.next-verify npm run build
  // Unset — which is how CI and the VPS run it — nothing changes.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // ⚠️ The image optimizer is OFF — a security setting, not a style one
  // (2026-10-16). Nothing in the app uses `next/image`, yet `next start` still
  // answers `/_next/image` for anyone on the internet, and on the Next 14 line
  // that endpoint carried advisories with no 14.x fix: remote code execution
  // when an AVIF file is optimized (GHSA-2xp9-vwfh-vxw4, critical), a denial of
  // service (GHSA-h64f-5h5j-jqjh) and a cache that can fill the disk
  // (GHSA-3x4c-7xq6-9pq8). With `unoptimized` the server answers the route
  // with a 404 before it reads a byte (next-server.js#handleNextImageRequest).
  // The installed 15.5 is past those advisories; it stays off because nothing uses
  // it. Drop it only if an image is meant to go through the optimizer. Pinned by
  // src/lib/imageOptimizerOff.test.ts, for this app and admin/.
  images: { unoptimized: true },
  // The DICOM viewer's library (`dwv`) names a NODE build in its package
  // `exports`, and the server compile follows it into a file that cannot be
  // bundled ("Can't resolve './'"). It is only ever imported in the browser, when
  // a scan is opened (`DicomViewer`, loaded with ssr:false); the server pass is
  // pointed at the browser build so it compiles and never runs it.
  webpack(config) {
    config.resolve.alias = {
      ...config.resolve.alias,
      dwv$: path.resolve(process.cwd(), 'node_modules/dwv/dist/dwv.min.js'),
    };
    return config;
  },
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
