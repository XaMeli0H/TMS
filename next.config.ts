import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // AGENTS.md holds the project conventions; `next dev` must not rewrite it.
  agentRules: false,
};

export default nextConfig;
