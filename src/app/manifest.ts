import type { MetadataRoute } from "next";
import { tokenCss, tokenValue } from "@/lib/pwa/tokens";

/** Icon files in public/icons/ (drawn in icon.svg, rendered by scripts/render-icons.mjs); `v` refreshes installed copies. */
const V = "?v=1";

/**
 * The installed app (docs/mobile.md). Built once at build time. `id` and `start_url` are "/": the app
 * sends each person to their own home page from there (homePath). The colours are the light theme's
 * page colour from the tokens (the running app then follows the shown theme: PwaRuntime).
 */
export default function manifest(): MetadataRoute.Manifest {
  const bg = tokenValue(tokenCss(), "light", "bg");
  return {
    id: "/",
    name: "TMS",
    short_name: "TMS",
    description: "Loads, fleet and back office of the carrier.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: bg,
    theme_color: bg,
    icons: [
      { src: `/icons/icon-192.png${V}`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `/icons/icon-512.png${V}`, sizes: "512x512", type: "image/png", purpose: "any" },
      { src: `/icons/maskable-192.png${V}`, sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: `/icons/maskable-512.png${V}`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
