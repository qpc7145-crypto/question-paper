export const ROLES = ["CONTROLLER", "SETTER", "TYPIST", "SUPERINTENDENT"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  CONTROLLER: "Controller of Examination",
  SETTER: "Paper Setter",
  TYPIST: "Paper Typist",
  SUPERINTENDENT: "Centre Superintendent",
};

export const ROLE_HOME: Record<Role, string> = {
  CONTROLLER: "/controller",
  SETTER: "/setter",
  TYPIST: "/typist",
  SUPERINTENDENT: "/centre",
};

export const PAPER_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "UNDER_MODIFICATION",
  "SENT_TO_CENTRE",
  "USED",
  "ARCHIVED",
] as const;
export type PaperStatus = (typeof PAPER_STATUSES)[number];

export const STATUS_LABEL: Record<PaperStatus, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Submitted",
  UNDER_MODIFICATION: "Under Modification",
  SENT_TO_CENTRE: "Sent to Centre",
  USED: "Used",
  ARCHIVED: "Archived",
};

export const EXAM_TYPES = ["MIDTERM", "FINAL", "SUPPLEMENTARY", "SPECIAL"] as const;

export const AUDIT_ACTIONS = [
  "LOGIN_SUCCESS",
  "LOGIN_FAILED",
  "LOGOUT",
  "ACCOUNT_CREATED",
  "ACCOUNT_UPDATED",
  "BIODATA_UPDATED",
  "SUBJECT_CREATED",
  "SUBJECT_UPDATED",
  "SUBJECT_DELETED",
  "SETTER_ASSIGNED",
  "TYPIST_ASSIGNED",
  "DELEGATION_CHANGED",
  "CENTRES_ASSIGNED",
  "CENTRE_CREATED",
  "CENTRE_UPDATED",
  "PAPER_DRAFT_SAVED",
  "PAPER_SUBMITTED",
  "PAPER_EDITED",
  "PAPER_FILE_UPLOADED",
  "PAPER_SENT_TO_CENTRE",
  "PAPER_RECALLED",
  "PAPER_ACCESSED",
  "PAPER_DOWNLOADED",
  "PAPER_MARKED_USED",
  "PAPER_ARCHIVED",
  "MODEL_RELEASE_CHANGED",
  "RESOURCE_UPLOADED",
  "RESOURCE_DELETED",
  "RESOURCE_DOWNLOADED",
  "PASSWORD_RESET_REQUESTED",
  "PASSWORD_RESET_COMPLETED",
  "PASSWORD_RESET_FAILED",
  "PASSWORD_CHANGED",
  "SETTINGS_UPDATED",
  "AUDIT_EXPORTED",
  "INTEGRATION_CALL",
  "API_CLIENT_CREATED",
  "API_CLIENT_REVOKED",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

// Each role has its own session cookie, so one browser can be signed in as a Controller in one tab
// and a Paper Setter in another. A request acts as one role: the area in its path (/controller,
// /api/setter, ...), else the role the tab sends in ROLE_HEADER (kept per tab in sessionStorage).
// One user per role at a time: signing in as a second Controller replaces the first.
export const SESSION_COOKIE = "qpb_session"; // the old shared cookie; only ever cleared now
export const sessionCookie = (role: Role) => `qpb_session_${role.toLowerCase()}`;
export const ROLE_HEADER = "x-qpb-role"; // sent by the browser tab
export const ACTING_ROLE_HEADER = "x-qpb-acting-role"; // set by middleware for server code; never taken from the client
export const TAB_ROLE_PARAM = "as"; // ?as=setter on pages outside a role area (/account, /demo/view), so a refresh keeps the role

const AREA_ROLE = new Map<string, Role>([["controller", "CONTROLLER"], ["setter", "SETTER"], ["typist", "TYPIST"], ["centre", "SUPERINTENDENT"]]);

// The role a page or API path belongs to: /controller/... and /api/controller/... are the Controller's.
export function roleForPath(path: string): Role | null {
  const m = /^\/(?:api\/)?([a-z]+)(?:[/?#]|$)/.exec(path);
  return (m && AREA_ROLE.get(m[1])) || null;
}

export function parseRole(v: string | null | undefined): Role | null {
  const up = v?.toUpperCase();
  return up && (ROLES as readonly string[]).includes(up) ? (up as Role) : null;
}
export const SESSION_TTL_SECONDS = 60 * 60 * 8; // one working day
