import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { SESSION_COOKIE_OPTIONS, signSession, verifySession } from "@/server/auth/session";
import { actingRole } from "@/server/auth/acting";
import { sessionCookie } from "@/lib/constants";
import { DEMO } from "@/lib/demo/flag";

// Design preview: re-issue this tab's session cookie with a new display name so the sidebar shows it.
export async function POST(req: Request) {
  if (!DEMO) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const role = actingRole();
  const token = role ? cookies().get(sessionCookie(role))?.value : undefined;
  const s = token ? await verifySession(token) : null;
  if (!s || !role || s.role !== role) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { displayName } = (await req.json().catch(() => ({}))) as { displayName?: unknown };
  const name = typeof displayName === "string" ? displayName.trim() : "";
  if (name.length < 2 || name.length > 120) return NextResponse.json({ error: "Display name must be 2–120 characters" }, { status: 400 });
  const res = NextResponse.json({ displayName: name });
  res.cookies.set(sessionCookie(role), await signSession({ ...s, name }), SESSION_COOKIE_OPTIONS);
  return res;
}

export const dynamic = "force-dynamic";
