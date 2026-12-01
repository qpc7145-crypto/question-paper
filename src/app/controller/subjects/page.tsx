"use client";
import Link from "next/link";
import { useState } from "react";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { api, fmtDateTime, qs, toLocalInput, useApi } from "@/lib/client";
import { EXAM_TYPES } from "@/lib/constants";
import { Alert, Card, Empty, Field, PageHeader, SemesterFilter, Spinner, StatusBadge, Table } from "@/components/ui";
import { confirmAction } from "@/components/ConfirmDialog";
import { SEMESTER_HINT, SEMESTER_PATTERN } from "@/lib/semesters";

type Subject = {
  id: string; code: string; title: string; semester: string; examType: string; examDate: string; submissionDeadline: string;
  setter: { id: string; displayName: string; email: string } | null; paper: { id: string; status: string } | null;
};
type Setter = { id: string; displayName: string; email: string; isActive: boolean; bioDataComplete: boolean | null; setterProfile: { subjectsEligible: string } | null };

const EMPTY = { code: "", title: "", semester: "", examType: "FINAL", examDate: "", submissionDeadline: "", setterId: "" };

export default function SubjectsPage() {
  const [semester, setSemester] = useState("");
  const { data, error, loading, reload } = useApi<{ subjects: Subject[]; semesters: string[] }>(`/api/controller/subjects${qs({ semester })}`);
  const setters = useApi<{ users: Setter[] }>("/api/controller/users?role=SETTER");
  const [form, setForm] = useState(EMPTY);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Subject | null>(null); // null = creating a new subject
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const activeSetters = (setters.data?.users ?? []).filter((s) => s.isActive);

  // Once the paper is past DRAFT the schedule is relied on; after the exam it is fixed.
  const paperStatus = editing?.paper?.status ?? "DRAFT";
  const scheduleLocked = paperStatus === "USED" || paperStatus === "ARCHIVED";

  function openCreate() {
    setEditing(null);
    setForm((f) => ({ ...EMPTY, semester: f.semester }));
    setMsg(null);
    setShowForm(true);
  }

  function openEdit(s: Subject) {
    setEditing(s);
    setForm({
      code: s.code, title: s.title, semester: s.semester, examType: s.examType,
      examDate: toLocalInput(s.examDate), submissionDeadline: toLocalInput(s.submissionDeadline), setterId: s.setter?.id ?? "",
    });
    setMsg(null);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeForm() {
    setShowForm(false);
    setEditing(null);
    setMsg(null);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null); // never leave the previous attempt's error on screen
    if (!form.title.trim()) return setMsg({ tone: "error", text: "Enter a title" });
    if (new Date(form.submissionDeadline) >= new Date(form.examDate)) {
      return setMsg({ tone: "error", text: "Submission deadline must be before the exam date" });
    }
    const examDate = new Date(form.examDate).toISOString();
    const submissionDeadline = new Date(form.submissionDeadline).toISOString();
    setBusy(true);
    try {
      if (!editing) {
        await api("/api/controller/subjects", {
          method: "POST",
          json: { ...form, title: form.title.trim(), examDate, submissionDeadline, setterId: form.setterId || null },
        });
        setForm({ ...EMPTY, semester: form.semester });
        setMsg({ tone: "success", text: `Subject ${form.code.trim().toUpperCase()} created` });
      } else {
        const scheduleChanged =
          form.examType !== editing.examType ||
          examDate !== new Date(editing.examDate).toISOString() ||
          submissionDeadline !== new Date(editing.submissionDeadline).toISOString();
        let confirmScheduleChange = false;
        if (scheduleChanged && paperStatus !== "DRAFT") {
          const ok = await confirmAction(
            `The paper for ${editing.code} has already been ${paperStatus === "SENT_TO_CENTRE" ? "sent to centres" : "submitted"}. ` +
              "Changing the exam type or dates affects the typist and every centre's unlock time" +
              (paperStatus === "SENT_TO_CENTRE" ? " (centres' unlock times that matched the old exam time move with it)" : "") +
              ". The old and new values are recorded in the audit log. Continue?",
            { title: "Change a submitted paper's schedule?", confirmLabel: "Change schedule", danger: true },
          );
          if (!ok) return;
          confirmScheduleChange = true;
        }
        await api(`/api/controller/subjects/${editing.id}`, {
          method: "PATCH",
          json: {
            title: form.title.trim(),
            ...(!scheduleLocked && { examType: form.examType, examDate, submissionDeadline }),
            ...(confirmScheduleChange && { confirmScheduleChange }),
          },
        });
        setMsg({ tone: "success", text: `Subject ${editing.code} updated` });
      }
      setShowForm(false);
      setEditing(null);
      reload();
    } catch (err) {
      setMsg({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function remove(s: Subject) {
    setMsg(null);
    if (!(await confirmAction(`Delete ${s.code} (${s.examType}, ${s.semester})? This can't be undone.`, { title: "Delete subject?", confirmLabel: "Delete", danger: true }))) return;
    try {
      await api(`/api/controller/subjects/${s.id}`, { method: "DELETE" });
      setMsg({ tone: "success", text: `Subject ${s.code} deleted` });
      if (editing?.id === s.id) closeForm();
    } catch (err) {
      setMsg({ tone: "error", text: (err as Error).message });
    }
    reload();
  }

  async function assign(s: Subject, setterId: string) {
    if (s.setter && !(await confirmAction("Re-assigning gives the new setter a blank draft. The current setter's draft is kept in the paper's history but they lose access to it. Continue?", { confirmLabel: "Re-assign" }))) return reload();
    try {
      await api(`/api/controller/subjects/${s.id}`, { method: "PATCH", json: { setterId: setterId || null } });
      setMsg({ tone: "success", text: `Setter updated for ${s.code}` });
    } catch (err) {
      setMsg({ tone: "error", text: (err as Error).message });
    }
    reload();
  }

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setMsg((m) => (m?.tone === "error" ? null : m)); // an error is about the old values
  };

  return (
    <>
      <PageHeader
        title="Subjects & Assignment"
        description="Create subjects and assign each to a Paper Setter. Typist and centre assignment is done on the paper page."
        actions={
          <>
            <SemesterFilter semesters={data?.semesters ?? []} value={semester} onChange={setSemester} />
            <button className="btn-primary" onClick={() => (showForm && !editing ? closeForm() : openCreate())}><Plus className="h-4 w-4" /> New subject</button>
          </>
        }
      />
      {msg && <div className="mb-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      {error && <Alert>{error}</Alert>}

      {showForm && (
        <Card title={editing ? `Edit ${editing.code} — ${editing.examType}, ${editing.semester}` : "Create subject"} className="mb-6">
          {editing && paperStatus !== "DRAFT" && (
            <div className="mb-4">
              <Alert tone="warning">
                {scheduleLocked
                  ? "This paper has been used in the exam, so only the title can be changed."
                  : "This subject's paper has already been submitted. Changing the exam type or dates asks for confirmation and is recorded in the audit log."}
              </Alert>
            </div>
          )}
          <form onSubmit={save} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Subject code" hint={editing ? "Can't be changed. Delete and re-create the subject instead." : undefined}>
              <input className="input uppercase" required minLength={2} placeholder="CS-301" value={form.code} onChange={set("code")} disabled={!!editing} />
            </Field>
            <Field label="Title" className="lg:col-span-2"><input className="input" required minLength={2} pattern=".*\S.*\S.*" title="At least 2 characters, not counting spaces" value={form.title} onChange={set("title")} /></Field>
            <Field label="Semester" hint={editing ? undefined : SEMESTER_HINT}><input className="input" required list="semesters" pattern={SEMESTER_PATTERN} title={SEMESTER_HINT} placeholder="Fall 2026" value={form.semester} onChange={set("semester")} disabled={!!editing} /></Field>
            <datalist id="semesters">{(data?.semesters ?? []).map((s) => <option key={s} value={s} />)}</datalist>
            <Field label="Exam type">
              <select className="input" value={form.examType} onChange={set("examType")} disabled={scheduleLocked}>{EXAM_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
            </Field>
            <Field label="Exam date & time"><input className="input" type="datetime-local" required value={form.examDate} onChange={set("examDate")} disabled={scheduleLocked} /></Field>
            <Field label="Submission deadline"><input className="input" type="datetime-local" required max={form.examDate || undefined} value={form.submissionDeadline} onChange={set("submissionDeadline")} disabled={scheduleLocked} /></Field>
            {!editing && (
              <Field label="Paper setter (optional)">
                <select className="input" value={form.setterId} onChange={set("setterId")}>
                  <option value="">— Assign later —</option>
                  {activeSetters.map((s) => <option key={s.id} value={s.id} disabled={!s.bioDataComplete}>{s.displayName}{s.bioDataComplete ? "" : " (bio-data pending, can't be assigned)"}</option>)}
                </select>
              </Field>
            )}
            <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
              <button className="btn-primary" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} {editing ? "Save changes" : "Create subject"}</button>
              <button type="button" className="btn-secondary" onClick={closeForm}>Cancel</button>
            </div>
          </form>
        </Card>
      )}

      <Card bodyClass="p-0">
        {loading ? <div className="px-5"><Spinner /></div> : (data?.subjects ?? []).length === 0 ? <Empty title="No subjects yet" /> : (
          <Table>
            <thead className="bg-[#F8FAFC]">
              <tr><th className="th">Subject</th><th className="th">Semester / Type</th><th className="th">Deadline</th><th className="th">Exam</th><th className="th">Setter</th><th className="th">Paper</th><th className="th"><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data!.subjects.map((s) => {
                const lockedSetter = !!s.paper && s.paper.status !== "DRAFT";
                return (
                  <tr key={s.id}>
                    <td className="td"><p className="font-medium">{s.code}</p><p className="text-muted">{s.title}</p></td>
                    <td className="td">{s.semester}<p className="text-xs text-muted">{s.examType}</p></td>
                    <td className="td">{fmtDateTime(s.submissionDeadline)}</td>
                    <td className="td">{fmtDateTime(s.examDate)}</td>
                    <td className="td min-w-[10rem]">
                      {lockedSetter ? (
                        <span>{s.setter?.displayName}</span>
                      ) : (
                        <select className="input" value={s.setter?.id ?? ""} onChange={(e) => assign(s, e.target.value)} aria-label={`Setter for ${s.code}`}>
                          <option value="">— Unassigned —</option>
                          {activeSetters.map((x) => <option key={x.id} value={x.id} disabled={!x.bioDataComplete}>{x.displayName}{x.bioDataComplete ? "" : " (bio-data pending)"}</option>)}
                        </select>
                      )}
                    </td>
                    <td className="td">
                      {s.paper ? <Link href={`/controller/papers/${s.paper.id}`} className="inline-flex flex-col gap-1"><StatusBadge status={s.paper.status} /><span className="text-xs text-[#1D4ED8] hover:underline">Open paper</span></Link> : <span className="text-muted">—</span>}
                    </td>
                    <td className="td">
                      <div className="flex justify-end gap-1.5">
                        <button className="btn-secondary btn-sm" onClick={() => openEdit(s)} aria-label={`Edit ${s.code}`} title="Edit"><Pencil className="h-3.5 w-3.5" /></button>
                        {!s.paper && (
                          <button className="btn-secondary btn-sm text-red-600" onClick={() => remove(s)} aria-label={`Delete ${s.code}`} title="Delete (only while no paper exists)"><Trash2 className="h-3.5 w-3.5" /></button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
