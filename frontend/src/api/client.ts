const API_BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");
const ACCESS_TOKEN_KEY = "plotos:accessToken";
const USER_ID_KEY = "plotos:userId";
const ACCOUNT_KEY = "plotos:account";
export const IS_DUMMY_MODE = import.meta.env.VITE_ENABLE_LIVE_API === "false";

function readSessionPinned(key: string): string | null {
  try {
    const pinned = sessionStorage.getItem(key);
    if (pinned) return pinned;
    const shared = localStorage.getItem(key);
    if (shared) {
      sessionStorage.setItem(key, shared);
      return shared;
    }
    return null;
  } catch {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }
}

function writeSessionPinned(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Ignore storage quota / private mode failures.
  }
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

export function getAccessToken(): string | null {
  return readSessionPinned(ACCESS_TOKEN_KEY);
}

export function getUserId(): string | null {
  return readSessionPinned(USER_ID_KEY);
}

export function setUserId(userId: string): void {
  writeSessionPinned(USER_ID_KEY, userId);
}

export function getAccountId(): string | null {
  return readSessionPinned(ACCOUNT_KEY);
}

export function setAccountId(accountId: string): void {
  writeSessionPinned(ACCOUNT_KEY, accountId);
}

export function clearAuthSession(): void {
  for (const key of [ACCESS_TOKEN_KEY, USER_ID_KEY, ACCOUNT_KEY]) {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // ignore
    }
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
}

export type ApiError = Error & { status?: number; detail?: unknown };

export const SLOW_START_EVENT = "plotos:slow-start";
export const AWAKE_EVENT = "plotos:awake";
const SLOW_START_MS = 5000;
let bootTimer: number | undefined;
let awake = false;

function watchBoot(): void {
  if (awake || bootTimer !== undefined) return;
  bootTimer = window.setTimeout(() => {
    bootTimer = undefined;
    window.dispatchEvent(new Event(SLOW_START_EVENT));
  }, SLOW_START_MS);
}

function markAwake(): void {
  if (awake) return;
  awake = true;
  if (bootTimer !== undefined) {
    window.clearTimeout(bootTimer);
    bootTimer = undefined;
  }
  window.dispatchEvent(new Event(AWAKE_EVENT));
}

/** Start the server while the user is still reading, so the first real request is warm. */
export async function prewarmServer(): Promise<void> {
  if (IS_DUMMY_MODE) return;
  watchBoot();
  try {
    await fetch(`${API_BASE}/api/health`);
    markAwake();
  } catch {
    // A failed ping leaves the slow-start banner in charge of the message.
  }
}

const DEFAULT_API_TIMEOUT_MS = 120000;

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (IS_DUMMY_MODE) {
    throw new Error("Dummy website mode is active: live API calls are disabled.");
  }
  const headers = new Headers(init.headers);
  const accessToken = getAccessToken();
  if (accessToken && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), DEFAULT_API_TIMEOUT_MS);
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  let response: Response;
  watchBoot();
  try {
    response = await fetch(`${API_BASE}/api${path}`, { ...init, headers, signal: controller.signal });
  } catch (cause) {
    if (controller.signal.aborted && !(externalSignal?.aborted)) {
      const timeoutError = new Error("The request timed out. Please try again.") as ApiError;
      timeoutError.cause = cause;
      throw timeoutError;
    }
    if (externalSignal?.aborted) {
      const abortError = new Error("Request cancelled.") as ApiError;
      abortError.name = "AbortError";
      abortError.cause = cause;
      throw abortError;
    }
    const error = new Error(
      `Cannot reach the Plotos API${API_BASE ? ` at ${API_BASE}` : ""}. Check VITE_API_URL and backend CORS.`,
    ) as ApiError;
    error.cause = cause;
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
  markAwake();

  const body = response.status === 204 ? undefined : await response.json().catch(() => undefined);
  if (!response.ok) {
    const detail = body && typeof body === "object" && "detail" in body ? body.detail : body;
    const message = describeError(detail, response.status);
    const error = new Error(message) as ApiError;
    error.status = response.status;
    error.detail = detail;
    throw error;
  }
  return body as T;
}

function describeError(detail: unknown, status: number): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const parts = detail.map((item) => {
      if (item && typeof item === "object" && "msg" in item) {
        const entry = item as { msg?: unknown; loc?: unknown };
        const field = Array.isArray(entry.loc) ? entry.loc.filter((part) => part !== "body").join(".") : "";
        return field ? `${field}: ${String(entry.msg)}` : String(entry.msg);
      }
      return String(item);
    });
    if (parts.length) return parts.join("; ");
  }
  return `API request failed (${status})`;
}

export function uploadPdf<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append("file", file);
  return api<T>(path, { method: "POST", body: form });
}

export function sseUrl(path: string): string {
  return `${API_BASE}/api${path}`;
}

export function storeAccessToken(token: string): void {
  writeSessionPinned(ACCESS_TOKEN_KEY, token);
}

export type StreamEvent = { id?: string; event: string; data: string };

export function streamSse(
  path: string,
  onProgress: (event: StreamEvent) => void,
  onDone: () => void,
  onError: (error: Error) => void,
  extraHeaders?: Record<string, string>,
): () => void {
  if (IS_DUMMY_MODE) {
    onError(new Error("Dummy website mode is active: live SSE stream is disabled."));
    return () => undefined;
  }
  const controller = new AbortController();
  let lastEventId = "";
  let retryDelay = 300;
  let consecutiveFailures = 0;

  async function connect(): Promise<void> {
    while (!controller.signal.aborted) {
      try {
        const headers = new Headers({ Accept: "text/event-stream" });
        const accessToken = getAccessToken();
        if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
        if (extraHeaders) {
          for (const [k, v] of Object.entries(extraHeaders)) {
            if (v) headers.set(k, v);
          }
        }
        if (lastEventId) headers.set("Last-Event-ID", lastEventId);

        const response = await fetch(sseUrl(path), { headers, signal: controller.signal });
        if (!response.ok) {
          const fatal = [401, 403, 404, 410].includes(response.status);
          const err = new Error(`SSE request failed (${response.status})`);
          if (fatal) {
            onError(err);
            return;
          }
          throw err;
        }
        if (!response.body) throw new Error("The browser does not support streamed responses.");

        retryDelay = 300;
        consecutiveFailures = 0;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (value) {
            buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, "\n");
            let boundary = buffer.indexOf("\n\n");
            while (boundary >= 0) {
              const frame = buffer.slice(0, boundary);
              buffer = buffer.slice(boundary + 2);
              const parsed = parseSseFrame(frame);
              if (parsed.id) lastEventId = parsed.id;
              if (parsed.event === "done") {
                onDone();
                return;
              }
              if (parsed.event === "progress") onProgress(parsed);
              boundary = buffer.indexOf("\n\n");
            }
          }
          if (done) {
            throw new Error("SSE stream closed unexpectedly.");
          }
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        consecutiveFailures += 1;
        const error = cause instanceof Error ? cause : new Error(String(cause));
        onError(error);
        if (consecutiveFailures >= 6) return;
      }
      await new Promise<void>((resolve) => window.setTimeout(resolve, retryDelay));
      retryDelay = Math.min(retryDelay * 2, 5000);
    }
  }

  void connect();
  return () => controller.abort();
}

function parseSseFrame(frame: string): StreamEvent {
  let id: string | undefined;
  let event = "message";
  const data: string[] = [];
  for (const line of frame.split("\n")) {
    if (line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "id") id = value;
    else if (field === "event") event = value;
    else if (field === "data") data.push(value);
  }
  return { id, event, data: data.join("\n") };
}
