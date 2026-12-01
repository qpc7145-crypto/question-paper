import type { z } from "zod";
import { prisma, withTx, type Tx } from "@/server/core/db";
import { HttpError } from "@/server/core/http";
import { writeAudit } from "@/server/modules/audit/service";
import type { Actor } from "@/server/policy";
import { listSemesters } from "@/server/modules/settings/service";
import { startDraft } from "@/server/modules/papers/service";
import { examInclude, subjectView } from "@/server/modules/papers/serializers";
import { ensureTerm, termWhere } from "./terms";
import { subjectPatchSchema, subjectSchema } from "./schema";

// The API calls an exam a "subject": { id, code, title, semester, examType, dates, setter, paper }.

const ACTIVE_SETTER = { where: { role: "SETTER" as const, revokedAt: null }, include: { user: { select: { id: true, displayName: true, email: true } } } };

// FR-4: a setter can only be given a subject once their bio-data is on file.
async function assertAssignableSetter(db: Tx, id: string) {
  const s = await db.user.findUnique({ where: { id }, include: { setterProfile: { select: { userId: true } } } });
  if (!s || s.role !== "SETTER" || !s.isActive) throw new HttpError(409, "Selected setter is not an active Paper Setter");
  if (!s.setterProfile) throw new HttpError(409, "This setter has not completed their bio-data yet and cannot be assigned a subject");
}

export async function listSubjects(semester?: string) {
  const exams = await prisma.exam.findMany({
    where: { term: termWhere(semester) },
    orderBy: [{ examDate: "asc" }],
    include: { ...examInclude, paper: { select: { id: true, status: true, assignments: ACTIVE_SETTER } } },
  });
  return {
    subjects: exams.map((e) => {
      const setter = e.paper?.assignments[0]?.user ?? null;
      return {
        ...subjectView(e),
        externalRef: e.externalRef,
        createdAt: e.createdAt,
        setterId: setter?.id ?? null,
        setter,
        // A paper whose setter was unassigned is kept (with its history) but not shown.
        paper: e.paper && setter ? { id: e.paper.id, status: e.paper.status } : null,
      };
    }),
    semesters: await listSemesters(),
  };
}

// Assigns a setter to an exam's paper: creates the paper on first assignment, otherwise
// revokes the previous setter and starts a fresh draft (the old draft stays in history).
async function assignSetter(tx: Tx, actor: Actor, examId: string, setterId: string | null) {
  const paper = await tx.paper.findUnique({ where: { examId } });
  const now = new Date();
  if (paper) {
    await tx.$queryRaw`SELECT 1 FROM "Paper" WHERE "id" = ${paper.id} FOR UPDATE`;
    await tx.paperAssignment.updateMany({ where: { paperId: paper.id, role: "SETTER", revokedAt: null }, data: { revokedAt: now } });
  }
  if (!setterId) return;
  const p = paper ?? (await tx.paper.create({ data: { examId } }));
  await tx.paperAssignment.create({ data: { paperId: p.id, userId: setterId, role: "SETTER", assignedById: actor.id } });
  await startDraft(tx, p.id, setterId);
}

// FR-6: create subject; optional FR-7 setter assignment creates the paper draft.
export function createSubject(actor: Actor, input: z.output<typeof subjectSchema>) {
  return withTx(async (tx) => {
    if (input.setterId) await assertAssignableSetter(tx, input.setterId);
    const term = await ensureTerm(tx, input.semester);
    const course = await tx.course.upsert({
      where: { code: input.code },
      update: { title: input.title }, // the course title follows its latest exam
      create: { code: input.code, title: input.title },
    });
    const dup = await tx.exam.findUnique({ where: { courseId_termId_examType: { courseId: course.id, termId: term.id, examType: input.examType } } });
    if (dup) throw new HttpError(409, "This subject already exists for that semester and exam type");
    const exam = await tx.exam.create({
      data: { courseId: course.id, termId: term.id, examType: input.examType, title: input.title, examDate: input.examDate, submissionDeadline: input.submissionDeadline },
      include: examInclude,
    });
    if (input.setterId) await assignSetter(tx, actor, exam.id, input.setterId);
    await writeAudit(tx, { actor, action: "SUBJECT_CREATED", entity: "Subject", entityId: exam.id, details: { code: input.code, semester: input.semester } });
    if (input.setterId) {
      await writeAudit(tx, { actor, action: "SETTER_ASSIGNED", entity: "Subject", entityId: exam.id, details: { setterId: input.setterId } });
    }
    return { ...subjectView(exam), setterId: input.setterId ?? null };
  });
}

// FR-6 / FR-7: update subject details and (re)assign the Setter.
export function updateSubject(actor: Actor, id: string, input: z.output<typeof subjectPatchSchema>) {
  return withTx(async (tx) => {
    const exam = await tx.exam.findUnique({ where: { id }, include: { paper: { include: { assignments: ACTIVE_SETTER } } } });
    if (!exam) throw new HttpError(404, "Subject not found");
    if (exam.paper) await tx.$queryRaw`SELECT 1 FROM "Paper" WHERE "id" = ${exam.paper.id} FOR UPDATE`;

    const examDate = input.examDate ?? exam.examDate;
    const deadline = input.submissionDeadline ?? exam.submissionDeadline;
    if (deadline >= examDate) throw new HttpError(400, "Submission deadline must be before the exam date");

    const currentSetterId = exam.paper?.assignments[0]?.userId ?? null;
    const { setterId, confirmScheduleChange, ...fields } = input;

    // Only fields that actually change are written and logged, with their old and new values.
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const rest: Partial<Pick<typeof exam, "title" | "examType" | "examDate" | "submissionDeadline">> = {};
    for (const k of ["title", "examType", "examDate", "submissionDeadline"] as const) {
      const next = fields[k];
      if (next === undefined) continue;
      const prev = exam[k];
      const same = prev instanceof Date && next instanceof Date ? prev.getTime() === next.getTime() : prev === next;
      if (same) continue;
      (rest as Record<string, unknown>)[k] = next;
      changes[k] = { from: prev, to: next };
    }

    // Once a paper is submitted, its schedule is relied on (typist, centres' unlock times):
    // changing it needs explicit confirmation, and is refused once the exam has been held.
    const scheduleChanged = ["examType", "examDate", "submissionDeadline"].some((k) => k in changes);
    const status = exam.paper && currentSetterId ? exam.paper.status : null;
    if (scheduleChanged && status && status !== "DRAFT") {
      if (status === "USED" || status === "ARCHIVED") {
        throw new HttpError(409, "The paper has already been used in the exam, so its exam type and dates can no longer be changed");
      }
      if (!confirmScheduleChange) {
        throw new HttpError(409, "The paper for this subject has already been submitted. Confirm the change to the exam type or dates to continue.");
      }
    }
    const setterChanged = setterId !== undefined && setterId !== currentSetterId;
    if (setterChanged) {
      if (exam.paper && currentSetterId && exam.paper.status !== "DRAFT") {
        throw new HttpError(409, "Setter cannot be changed after the paper has been submitted");
      }
      if (setterId) await assertAssignableSetter(tx, setterId);
    }

    const updated = await tx.exam.update({ where: { id }, data: rest, include: examInclude });
    if (setterChanged) await assignSetter(tx, actor, id, setterId);
    // Keep each centre's unlock time in sync when the exam is rescheduled.
    if (rest.examDate && exam.paper) {
      await tx.paperCentre.updateMany({
        where: { paperId: exam.paper.id, availableFrom: exam.examDate, downloadCount: 0 },
        data: { availableFrom: rest.examDate },
      });
    }
    if (Object.keys(changes).length) {
      await writeAudit(tx, {
        actor,
        action: "SUBJECT_UPDATED",
        entity: "Subject",
        entityId: id,
        details: { changes, ...(scheduleChanged && status && status !== "DRAFT" && { paperStatus: status, confirmed: true }) },
      });
    }
    if (setterChanged) {
      await writeAudit(tx, { actor, action: "SETTER_ASSIGNED", entity: "Subject", entityId: id, details: { from: currentSetterId, to: setterId } });
    }
    return { ...subjectView(updated), setterId: setterChanged ? setterId : currentSetterId };
  });
}

// Deletes a subject that never got a paper (no setter was ever assigned). Once a paper exists,
// its versions and history must be kept, so the subject stays.
export function deleteSubject(actor: Actor, id: string) {
  return withTx(async (tx) => {
    const exam = await tx.exam.findUnique({
      where: { id },
      include: { ...examInclude, paper: { select: { id: true } }, _count: { select: { resources: true } } },
    });
    if (!exam) throw new HttpError(404, "Subject not found");
    if (exam.paper) throw new HttpError(409, "This subject already has a paper (a setter was assigned), so it can't be deleted");
    if (exam._count.resources > 0) throw new HttpError(409, "Remove the syllabus files attached to this subject before deleting it");
    await tx.exam.delete({ where: { id } });
    await writeAudit(tx, {
      actor,
      action: "SUBJECT_DELETED",
      entity: "Subject",
      entityId: id,
      details: { code: exam.course.code, title: exam.title, semester: subjectView(exam).semester, examType: exam.examType },
    });
  });
}
