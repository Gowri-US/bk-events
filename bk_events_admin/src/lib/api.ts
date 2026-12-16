/**
 * Browser API client for the admin app. Same-origin (/api/v1 is rewritten to the backend), so the
 * httpOnly session cookies ride along. State-changing calls echo the readable `bk_csrf` cookie in
 * `X-CSRF-Token`; a 401 triggers one cookie refresh and a retry.
 */
export type FieldIssue = { field: string; issue: string };
export type Money = { amount_minor: number; currency: string; formatted: string };
export type Page<T> = { data: T[]; page: { page: number; page_size: number; total: number } };

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: FieldIssue[] = [],
  ) {
    super(message);
  }
}

const BASE = "/api/v1";

function csrf(): string | undefined {
  return document.cookie
    .split("; ")
    .find((c) => c.startsWith("bk_csrf="))
    ?.slice(8);
}

let refreshing: Promise<boolean> | null = null;

function refresh(): Promise<boolean> {
  refreshing ??= fetch(`${BASE}/auth/admin/refresh`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "X-CSRF-Token": decodeURIComponent(csrf() ?? "") },
  })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export type RequestOptions = { body?: unknown; query?: Record<string, string | number | boolean | undefined | null>; idempotencyKey?: string };

export async function api<T>(method: string, path: string, opts: RequestOptions = {}, retried = false): Promise<T> {
  const qs = opts.query
    ? new URLSearchParams(
        Object.entries(opts.query)
          .filter(([, v]) => v !== undefined && v !== null && v !== "")
          .map(([k, v]) => [k, String(v)]),
      ).toString()
    : "";
  const headers: Record<string, string> = { Accept: "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET") {
    const token = csrf();
    if (token) headers["X-CSRF-Token"] = decodeURIComponent(token);
  }
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;

  const res = await fetch(`${BASE}${path}${qs ? `?${qs}` : ""}`, {
    method,
    headers,
    credentials: "same-origin",
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });

  if (res.status === 401 && !retried && !path.startsWith("/auth/admin/")) {
    if (await refresh()) return api<T>(method, path, opts, true);
  }
  if (res.status === 204) return undefined as T;
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? "HTTP_ERROR", e?.message ?? res.statusText, e?.details ?? []);
  }
  return json as T;
}

export const get = <T,>(path: string, query?: RequestOptions["query"]) => api<T>("GET", path, { query });
export const post = <T,>(path: string, body?: unknown, idempotencyKey?: string) => api<T>("POST", path, { body, idempotencyKey });
export const patch = <T,>(path: string, body?: unknown) => api<T>("PATCH", path, { body });

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const extra = e.details.map((d) => `${d.field}: ${d.issue}`).join(", ");
    return extra ? `${e.message} (${extra})` : e.message;
  }
  return e instanceof Error ? e.message : "Something went wrong";
}

/** GET a file (CSV etc.) through the session and hand it to the browser as a download. */
export async function download(path: string, query: RequestOptions["query"], fallbackName: string, retried = false): Promise<void> {
  const qs = new URLSearchParams(Object.entries(query ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)])).toString();
  const res = await fetch(`${BASE}${path}${qs ? `?${qs}` : ""}`, { credentials: "same-origin" });
  if (res.status === 401 && !retried && (await refresh())) return download(path, query, fallbackName, true);
  if (!res.ok) {
    const e = (await res.json().catch(() => null))?.error;
    throw new ApiError(res.status, e?.code ?? "HTTP_ERROR", e?.message ?? res.statusText, e?.details ?? []);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Multipart image upload to an admin endpoint (field `file`); the API stores it and returns `{ media_id, url }`. */
export async function uploadImage(path: string, file: File, retried = false): Promise<{ media_id: string; url: string | null }> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = csrf();
  if (token) headers["X-CSRF-Token"] = decodeURIComponent(token);
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${BASE}${path}`, { method: "POST", headers, credentials: "same-origin", body: form });
  if (res.status === 401 && !retried && (await refresh())) return uploadImage(path, file, true);
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? "HTTP_ERROR", e?.message ?? res.statusText, e?.details ?? []);
  }
  return json;
}
