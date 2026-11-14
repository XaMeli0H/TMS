import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // AGENTS.md holds the project conventions; `next dev` must not rewrite it.
  agentRules: false,
  async headers() {
    return [
      {
        // The invite/recovery page carries a one-time token in its URL: never send it on, never index it.
        source: "/auth/callback",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
};

export default nextConfig;
