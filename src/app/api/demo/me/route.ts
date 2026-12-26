import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { verifySession } from "@/server/auth/session";
import { actingRole } from "@/server/auth/acting";
import { sessionCookie } from "@/lib/constants";
import { DEMO } from "@/lib/demo/flag";

// Design preview: tells the in-browser demo backend who is signed in, from the session cookie of
// the role this tab acts as.
export async function GET() {
  if (!DEMO) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const role = actingRole();
  const token = role ? cookies().get(sessionCookie(role))?.value : undefined;
  const s = token ? await verifySession(token) : null;
  if (!s || s.role !== role) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ id: s.sub, role: s.role, name: s.name });
}

export const dynamic = "force-dynamic";
