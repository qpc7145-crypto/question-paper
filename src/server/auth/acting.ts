import { headers } from "next/headers";
import { ACTING_ROLE_HEADER, parseRole, type Role } from "@/lib/constants";

// The role this request acts as, as decided by middleware (which overwrites any client value).
// Server code reads only this role's session cookie, so tabs signed in as other roles never interfere.
export function actingRole(): Role | null {
  return parseRole(headers().get(ACTING_ROLE_HEADER));
}
