import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { prisma } from "@/server/core/db";
import { HttpError } from "@/server/core/http";
import { SESSION_COOKIE, sessionCookie, type Role } from "@/lib/constants";
import { SESSION_COOKIE_OPTIONS, signSession, verifySession } from "@/server/auth/session";
import { actingRole } from "@/server/auth/acting";

export type SessionUser = {
  id: string;
  email: string;
  role: Role;
  displayName: string;
  profileComplete: boolean;
  centreId: string | null;
};

// Every API call re-validates against the database: deactivated users and
// revoked sessions (sessionVersion bump) are rejected immediately.
// Only the session of the role this request acts as (chosen by middleware) is considered.
export async function getSessionUser(): Promise<SessionUser | null> {
  const role = actingRole();
  if (!role) return null;
  const token = cookies().get(sessionCookie(role))?.value;
  if (!token) return null;
  const claims = await verifySession(token);
  if (!claims || claims.role !== role) return null;
  const user = await prisma.user.findUnique({
    where: { id: claims.sub },
    include: {
      setterProfile: { select: { userId: true } },
      superintendent: { select: { userId: true } },
      centre: { select: { id: true } },
    },
  });
  if (!user || !user.isActive || user.sessionVersion !== claims.sv) return null;
  return {
    id: user.id,
    email: user.email,
    role: user.role as Role,
    displayName: user.displayName,
    profileComplete: isProfileComplete(user.role as Role, !!user.setterProfile, !!user.superintendent),
    centreId: user.centre?.id ?? null,
  };
}

export function isProfileComplete(role: Role, hasSetterProfile: boolean, _hasSupProfile: boolean) {
  // FR-4: only the Setter is hard-gated on bio-data.
  return role === "SETTER" ? hasSetterProfile : true;
}

export async function requireUser(...roles: Role[]): Promise<SessionUser> {
  const u = await getSessionUser();
  if (!u) throw new HttpError(401, "Not authenticated");
  if (roles.length && !roles.includes(u.role)) throw new HttpError(403, "You do not have access to this resource");
  return u;
}

// Setter endpoints (other than bio-data) are blocked until bio-data is complete (FR-4).
export async function requireSetterWithProfile() {
  const u = await requireUser("SETTER");
  if (!u.profileComplete) throw new HttpError(403, "Complete your bio-data before accessing paper assignments");
  return u;
}

export async function requireCentreUser() {
  const u = await requireUser("SUPERINTENDENT");
  if (!u.centreId) throw new HttpError(403, "No examination centre is linked to your account");
  return u as SessionUser & { centreId: string };
}

export const hasSuperintendentBioData = async (userId: string) =>
  !!(await prisma.superintendentProfile.findUnique({ where: { userId }, select: { userId: true } }));

// FR-5: like the Setter (FR-4), a Superintendent gets no paper content until their bio-data
// is on file. They can still see their schedule, so they know what's coming.
export async function requireCentreUserWithBioData() {
  const u = await requireCentreUser();
  if (!(await hasSuperintendentBioData(u.id))) {
    throw new HttpError(403, "Complete your bio-data (Profile page) before opening or downloading exam papers");
  }
  return u;
}

export async function issueSession(user: { id: string; role: string; displayName: string; sessionVersion: number }, profileComplete: boolean) {
  const token = await signSession({
    sub: user.id,
    role: user.role as Role,
    name: user.displayName,
    sv: user.sessionVersion,
    pc: profileComplete,
  });
  // Sets only this role's cookie: a session of another role (another tab) is left alone.
  cookies().set(sessionCookie(user.role as Role), token, SESSION_COOKIE_OPTIONS);
  cookies().delete(SESSION_COOKIE); // the old shared cookie, if this browser still has one
}

// Signs out the role this request acts as; other roles signed in elsewhere in the browser stay.
export function clearSession() {
  const role = actingRole();
  if (role) cookies().set(sessionCookie(role), "", { ...SESSION_COOKIE_OPTIONS, maxAge: 0 });
  cookies().delete(SESSION_COOKIE);
}

export const hashPassword = (pw: string) => bcrypt.hash(pw, 12);
export const checkPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);
