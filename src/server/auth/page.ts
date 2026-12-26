import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sessionCookie, type Role } from "@/lib/constants";
import { verifySession } from "@/server/auth/session";
import { actingRole } from "@/server/auth/acting";

// For server layouts: read the (already middleware-checked) session claims of the role this page
// belongs to: the given area role, else the role middleware resolved (e.g. /account?as=setter).
export async function pageSession(role?: Role) {
  const r = role ?? actingRole();
  const token = r ? cookies().get(sessionCookie(r))?.value : undefined;
  const s = token ? await verifySession(token) : null;
  if (!s || s.role !== r) redirect("/login");
  return s;
}
