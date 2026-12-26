import { NextResponse, type NextRequest } from "next/server";
import { verifySession, type SessionClaims } from "@/server/auth/session";
import {
  ACTING_ROLE_HEADER, ROLE_HEADER, ROLE_HOME, ROLES, TAB_ROLE_PARAM, parseRole, roleForPath, sessionCookie, type Role,
} from "@/lib/constants";
import { DEMO } from "@/lib/demo/flag";

// Page-level RBAC. API routes perform their own (database-backed) checks too.
//
// Every role has its own session cookie (see sessionCookie), so tabs signed in as different roles
// don't overwrite each other. Middleware decides which role a request acts as and passes it to
// server code in ACTING_ROLE_HEADER; guard.ts and page.ts read only that role's cookie.

const PUBLIC = ["/login", "/forgot-password"];

async function sessionFor(req: NextRequest, role: Role): Promise<SessionClaims | null> {
  const token = req.cookies.get(sessionCookie(role))?.value;
  const s = token ? await verifySession(token) : null;
  return s && s.role === role ? s : null;
}

// Which role this request acts as, in order of certainty:
// 1. the role area in the path (/controller/..., /api/setter/...);
// 2. the role the tab sent (header from api(), or ?as= on pages like /account);
// 3. the page that linked here (Referer), for plain links such as file downloads;
// 4. the only role signed in, if there is just one.
async function actingRole(req: NextRequest): Promise<Role | null> {
  const { pathname, searchParams, origin } = req.nextUrl;
  const explicit =
    roleForPath(pathname) ?? parseRole(req.headers.get(ROLE_HEADER)) ?? parseRole(searchParams.get(TAB_ROLE_PARAM));
  if (explicit) return explicit;
  const ref = req.headers.get("referer");
  if (ref) {
    try {
      const u = new URL(ref);
      const fromRef = u.origin === origin ? roleForPath(u.pathname) ?? parseRole(u.searchParams.get(TAB_ROLE_PARAM)) : null;
      if (fromRef) return fromRef;
    } catch {
      /* malformed referer: ignore */
    }
  }
  const signedIn = (await Promise.all(ROLES.map(async (r) => ((await sessionFor(req, r)) ? r : null)))).filter(Boolean) as Role[];
  return signedIn.length === 1 ? signedIn[0] : null;
}

// Forward the decided role to server code. Always overwritten, so a client can't supply it.
function withRole(req: NextRequest, role: Role | null) {
  const headers = new Headers(req.headers);
  if (role) headers.set(ACTING_ROLE_HEADER, role);
  else headers.delete(ACTING_ROLE_HEADER);
  return headers;
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const role = await actingRole(req);
  const next = () => NextResponse.next({ request: { headers: withRole(req, role) } });

  if (pathname.startsWith("/api/")) {
    // Design preview: no backend. Links to files and exports get a placeholder page instead.
    if (DEMO && !pathname.startsWith("/api/demo/") && pathname !== "/api/auth/logout") {
      const url = new URL("/api/demo/unavailable", req.url);
      const headers = withRole(req, role);
      headers.set("x-demo-from", pathname + req.nextUrl.search);
      return NextResponse.rewrite(url, { request: { headers } });
    }
    return next();
  }

  // Sign-in stays reachable while another role is signed in, so a second tab can sign in as someone else.
  if (PUBLIC.some((p) => pathname.startsWith(p))) return next();

  const session = role ? await sessionFor(req, role) : null;

  if (pathname === "/") {
    return NextResponse.redirect(new URL(session ? ROLE_HOME[session.role] : "/login", req.url));
  }

  if (pathname.startsWith("/account")) {
    if (!session) return NextResponse.redirect(new URL("/login", req.url));
    // Put the role in the URL so a refresh of this tab stays on the same user.
    if (parseRole(req.nextUrl.searchParams.get(TAB_ROLE_PARAM)) !== session.role) {
      const url = req.nextUrl.clone();
      url.searchParams.set(TAB_ROLE_PARAM, session.role.toLowerCase());
      return NextResponse.redirect(url);
    }
    return next();
  }

  const area = roleForPath(pathname);
  if (area) {
    if (!session) {
      const url = new URL("/login", req.url);
      url.searchParams.set("next", pathname);
      return NextResponse.redirect(url);
    }
    // FR-4 gate: setters must complete bio-data first.
    if (session.role === "SETTER" && !session.pc && !pathname.startsWith("/setter/biodata")) {
      return NextResponse.redirect(new URL("/setter/biodata", req.url));
    }
  }
  return next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
