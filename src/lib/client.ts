"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ROLE_HEADER, TAB_ROLE_PARAM, parseRole, roleForPath, type Role } from "@/lib/constants";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// ---------------------------------------------------------------- per-tab role
// Each role has its own session cookie, so different tabs can be signed in as different roles.
// The tab remembers its role in sessionStorage (per tab, survives refresh, never shared with other
// tabs and fires no "storage" events in them) and sends it with every API call.
const TAB_ROLE_KEY = "qpb-tab-role";

export function tabRole(): Role | null {
  if (typeof window === "undefined") return null;
  const fromUrl = roleForPath(window.location.pathname) ?? parseRole(new URLSearchParams(window.location.search).get(TAB_ROLE_PARAM));
  try {
    if (fromUrl) window.sessionStorage.setItem(TAB_ROLE_KEY, fromUrl);
    return fromUrl ?? parseRole(window.sessionStorage.getItem(TAB_ROLE_KEY));
  } catch {
    return fromUrl; // storage blocked
  }
}

export function roleHeaders(): Record<string, string> {
  const r = tabRole();
  return r ? { [ROLE_HEADER]: r } : {};
}

// Signs out this tab's role only; tabs signed in as other roles stay signed in.
export async function signOutTab() {
  await fetch("/api/auth/logout", { method: "POST", headers: roleHeaders() }).catch(() => undefined);
  try {
    window.sessionStorage.removeItem(TAB_ROLE_KEY);
  } catch {
    /* ignore */
  }
}

async function handle401(status: number) {
  if (status === 401 && typeof window !== "undefined") {
    // Session revoked server-side: clear the cookie so middleware doesn't bounce us back.
    await signOutTab();
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
  }
}

export async function api<T = unknown>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "1") {
    const { demoApi } = await import("@/lib/demo/api");
    return demoApi<T>(url, init);
  }
  const { json, ...rest } = init ?? {};
  const res = await fetch(url, {
    ...rest,
    headers: { ...roleHeaders(), ...(json !== undefined && { "Content-Type": "application/json" }), ...rest.headers },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // A 401 from sign-in means wrong credentials, not an expired session: let the form show it.
    if (!url.startsWith("/api/auth/login")) await handle401(res.status);
    throw new ApiError(res.status, (data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function useApi<T>(url: string | null) {
  // Data is tagged with the URL it came from. When the URL changes (e.g. a report tab switch),
  // the old response is never handed to a render that expects the new shape.
  const [state, setState] = useState<{ url: string | null; data: T | null }>({ url: null, data: null });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const urlRef = useRef(url);
  urlRef.current = url;

  const reload = useCallback(async () => {
    const u = urlRef.current;
    if (!u) return;
    setLoading(true);
    try {
      const d = await api<T>(u);
      if (urlRef.current !== u) return; // a newer request superseded this one
      setState({ url: u, data: d });
      setError(null);
    } catch (e) {
      if (urlRef.current !== u) return;
      setState({ url: u, data: null });
      setError((e as Error).message);
    } finally {
      if (urlRef.current === u) setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [url, reload]);

  const setData = useCallback((d: T | null) => setState({ url: urlRef.current, data: d }), []);
  const fresh = state.url === url;
  return { data: fresh ? state.data : null, error: fresh ? error : null, loading: loading || !fresh, reload, setData };
}

export function qs(params: Record<string, string | number | undefined | null>) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => v !== undefined && v !== null && v !== "" && sp.set(k, String(v)));
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export const fmtDateTime = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";
export const fmtDate = (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleDateString(undefined, { dateStyle: "medium" }) : "—");
export const fmtBytes = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// For <input type="datetime-local"> values in the viewer's local time.
export function toLocalInput(d: string | Date) {
  const x = new Date(d);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
}
