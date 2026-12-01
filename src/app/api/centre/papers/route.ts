import { ok, route } from "@/server/core/http";
import { hasSuperintendentBioData, requireCentreUser } from "@/server/auth/guard";
import { centreSchedule } from "@/server/modules/distribution/service";
import { centreAssignmentView } from "@/server/modules/papers/serializers";

// Centre sees exam schedule for its own centre only — no setter/typist identity, no content.
// Downloads stay blocked until the Superintendent's bio-data is on file (bioDataComplete).
export const GET = route(async () => {
  const u = await requireCentreUser();
  const now = new Date();
  const [{ centre, assignments }, bioDataComplete] = await Promise.all([centreSchedule(u.centreId), hasSuperintendentBioData(u.id)]);
  return ok({ centre, serverNow: now, bioDataComplete, papers: assignments.map((a) => centreAssignmentView(a, now)) });
});

export const dynamic = "force-dynamic";
