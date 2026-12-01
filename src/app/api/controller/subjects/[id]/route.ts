import { body, ok, route } from "@/server/core/http";
import { requireUser } from "@/server/auth/guard";
import { deleteSubject, updateSubject } from "@/server/modules/academics/service";
import { subjectPatchSchema } from "@/server/modules/academics/schema";

type Ctx = { params: { id: string } };

// FR-6 / FR-7: update subject details and (re)assign the Setter.
export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const actor = await requireUser("CONTROLLER");
  return ok({ subject: await updateSubject(actor, params.id, await body(req, subjectPatchSchema)) });
});

// FR-6: delete a subject that has no paper yet.
export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  const actor = await requireUser("CONTROLLER");
  await deleteSubject(actor, params.id);
  return ok({ ok: true });
});

export const dynamic = "force-dynamic";
