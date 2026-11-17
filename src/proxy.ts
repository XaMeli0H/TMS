// Runs before every matched request (Next 16 `proxy`, formerly middleware; Node.js runtime).
//
// 0. Answers 404 to a wrong-shaped path in the driver link's area (/u, /api/u)
//    before anything else: no redirect, so a token in it never reaches `next=`.
// 1. Refreshes the Supabase session cookie once per request.
// 2. Sends a request without a session to /login?next=<path>.
// 3. Tells the app which path is being rendered: request header
//    `x-tms-pathname` (the (app) layout picks the sidebar mode from it).
//
// This is only the optimistic first layer: pages and server actions check the
// session and rights themselves (src/lib/auth/guards.ts), and RLS checks again.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isPublicPath, isRefusedDriverPath } from "@/lib/auth/public-paths";
import { safeNextPath } from "@/lib/auth/safe-next";
import { isAuthOutage } from "@/lib/supabase/auth-outage";

/** Request header the (app) layout reads for the path being rendered (navModeFor). */
const PATHNAME_HEADER = "x-tms-pathname";

export async function proxy(request: NextRequest) {
  if (isRefusedDriverPath(request.nextUrl.pathname)) {
    return new NextResponse("Not found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" },
    });
  }
  // Always our value, never the client's: set on the request before any
  // NextResponse.next({ request }) below copies its headers on to the app,
  // so the plain path and the refreshed-cookie path both carry it.
  request.headers.set(PATHNAME_HEADER, request.nextUrl.pathname);
  let response = NextResponse.next({ request });
  // Cache headers @supabase/ssr sends with refreshed auth cookies (no-store
  // and friends): a CDN must never serve one user's session cookie to another.
  const authHeaders: Record<string, string> = {};

  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        Object.assign(authHeaders, headers);
        for (const [k, v] of Object.entries(authHeaders)) response.headers.set(k, v);
      },
    },
  });

  // One Auth round trip at most: getClaims() refreshes an expired access token
  // (new cookies via setAll) and verifies the JWT. Instant revocation is the
  // job of getUser() in getSessionContext, not of this check.
  let signedIn = false;
  let outage = false;
  try {
    const { data, error } = await supabase.auth.getClaims();
    signedIn = Boolean(data?.claims?.sub);
    outage = !signedIn && isAuthOutage(error);
  } catch {
    // A malformed session cookie can make the client throw a non-Auth error.
    // That is no session, not a server error.
  }

  const { pathname, search } = request.nextUrl;
  // An Auth outage is not "signed out": let the request through, the page's
  // own guard decides, instead of throwing everyone onto the login form.
  if (signedIn || outage || isPublicPath(pathname, process.env.NODE_ENV)) return response;

  const login = request.nextUrl.clone();
  login.pathname = "/login";
  login.search = "";
  login.searchParams.set("next", safeNextPath(pathname + search, "/"));
  const redirect = NextResponse.redirect(login);
  // Cookies and cache headers set during the refresh attempt travel with the redirect.
  for (const c of response.cookies.getAll()) redirect.cookies.set(c);
  for (const [k, v] of Object.entries(authHeaders)) redirect.headers.set(k, v);
  return redirect;
}

export const config = {
  // Not run for Next internals (/_next/*), the top-level public files and the app icons
  // (public/icons/: the manifest's icons are fetched without the session cookie).
  // Everything else, including any file-looking path such as /loads/x.png or
  // /reports/export.txt, goes through the session check.
  matcher: [
    "/((?!_next/|icons/|favicon\\.ico$|robots\\.txt$|sitemap\\.xml$|manifest\\.webmanifest$|icon\\.png$|icon\\.svg$|apple-icon\\.png$).*)",
  ],
};
