import type { NextConfig } from "next";

/**
 * Sent with every response (final review A, Minor 8): the app is never framed
 * (clickjacking), files are never MIME-sniffed, and other sites see the origin
 * only. No script, style, connect, image or worker policy is set: the
 * framework's inline scripts, the map's worker and its tile hosts would need
 * long allow-lists, and a wrong one breaks the live map; framing is the part a
 * content security policy is needed for here. HSTS only in production: a
 * development server answers over plain http on localhost.
 */
function securityHeaders(): { key: string; value: string }[] {
  const headers = [
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ];
  if (process.env.NODE_ENV === "production") headers.push({ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" });
  return headers;
}

const nextConfig: NextConfig = {
  // AGENTS.md holds the project conventions; `next dev` must not rewrite it.
  agentRules: false,
  // Phase 12, Import: the spreadsheet library runs on the server only and is loaded from node_modules as is.
  serverExternalPackages: ["exceljs"],
  // Group 3, point 3: a rate confirmation (at most 4 MB) is posted to a server action; the limit is the raw
  // multipart body, so it leaves room for the form's own bytes. Vercel's own body limit is 4.5 MB.
  experimental: { serverActions: { bodySizeLimit: "4.2mb" } },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders() },
      {
        // The invite/recovery page carries a one-time token in its URL: never send it on, never index it.
        // Listed after the rule above: for the same key the last matching rule wins.
        source: "/auth/callback",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // The sign-in page may carry a room invitation's link in `next` (it returns there after signing in):
      // never send it on, never index it, here or on the pages linked from it (review round 3, L2).
      ...["/login", "/login/:path*"].map((source) => ({
        source,
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      })),
      // The road-camera still is a raster picture from the guarded route: no referrer, and it may run nothing and never be framed.
      {
        source: "/live/still/:truckId",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Content-Security-Policy", value: "default-src 'none'; sandbox; frame-ancestors 'none'" },
        ],
      },
      // A room file's view address redirects to a signed storage link: never send it on as a referrer.
      { source: "/files/:id", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
      // The driver upload link (Phase 4, task 5): its page and routes carry the token in the path.
      // Never sent on as a referrer, never indexed, never cached (the routes and the page say no-store themselves too).
      ...["/u/:token", "/api/u/:token/:step"].map((source) => ({
        source,
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "no-store" },
        ],
      })),
    ];
  },
};

export default nextConfig;
