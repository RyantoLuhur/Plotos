/**
 * Per-browser inbox for long-running Plotos jobs.
 *
 * The campus WebSocket is anonymous, so notifications must never be broadcast
 * from the server. Instead each browser keeps the ids it started (assessment
 * run, explore run, roadmap run), polls their status, and shows the result as a
 * message in the 3D world. runId/exploreId double as capability tokens, so this
 * store must never contain another visitor's ids.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api/client";

export type InboxKind = "assessment" | "explore" | "roadmap";
export type InboxStatus = "running" | "ready" | "failed";

export interface InboxItem {
  id: string;
  kind: InboxKind;
  runId: string;
  title: string;
  target?: string;
  href: string;
  portal: "hub" | "explore";
  /** Explore SSE/profile capability token. Session-only, never shared. */
  token?: string;
  createdAt: number;
  status: InboxStatus;
  read: boolean;
  error?: string;
}

export interface WorldInboxItem {
  id: string;
  kind: InboxKind;
  title: string;
  status: InboxStatus;
  createdAt: number;
  portal: "hub" | "explore";
  read: boolean;
}

export interface TrackInboxInput {
  id: string;
  kind: InboxKind;
  runId: string;
  title: string;
  target?: string;
  href: string;
  portal: "hub" | "explore";
  token?: string;
}

const STORAGE_KEY = "plotos:inbox:v1";
const MAX_ITEMS = 10;
const TTL_MS = 6 * 60 * 60 * 1000;
// 3s for the first minute, then 6s, then 12s. Never more than a few requests.
const POLL_STEPS = [3000, 6000, 12000];

function readStored(): InboxItem[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    const now = Date.now();
    return raw
      .filter((item): item is InboxItem => Boolean(item && typeof item.id === "string" && item.status))
      .filter((item) => now - Number(item.createdAt || 0) < TTL_MS)
      .slice(0, MAX_ITEMS);
  } catch {
    return [];
  }
}

function writeStored(items: InboxItem[]): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, MAX_ITEMS)));
  } catch {
    // Session storage is best-effort; the in-memory list still works.
  }
}

function statusFromPayload(payload: { status?: string }): InboxStatus | "running" {
  const status = String(payload?.status ?? "").toLowerCase();
  if (status === "completed") return "ready";
  if (status === "failed" || status === "error") return "failed";
  return "running";
}

async function pollItem(item: InboxItem): Promise<InboxStatus> {
  if (item.kind === "explore") {
    const payload = await api<{ status?: string }>(
      `/explore/${encodeURIComponent(item.runId)}`,
      item.token ? { headers: { "X-Explore-Token": item.token } } : undefined,
    );
    return statusFromPayload(payload);
  }
  const payload = await api<{ status?: string }>(`/runs/${encodeURIComponent(item.runId)}`);
  return statusFromPayload(payload);
}

export function useInbox() {
  const [items, setItems] = useState<InboxItem[]>(readStored);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const nextPollRef = useRef<Record<string, number>>({});

  useEffect(() => {
    writeStored(items);
  }, [items]);

  const track = useCallback((input: TrackInboxInput) => {
    setItems((prev) => {
      const existing = prev.find((item) => item.id === input.id);
      const next: InboxItem = {
        createdAt: existing?.createdAt ?? Date.now(),
        status: "running",
        read: false,
        ...input,
      };
      // Freshly tracked work always starts unread and pollable again.
      return [next, ...prev.filter((item) => item.id !== input.id)].slice(0, MAX_ITEMS);
    });
    nextPollRef.current[input.id] = 0;
  }, []);

  const markRead = useCallback((id: string) => {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, read: true } : item)));
  }, []);

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // One poll loop owns every running item. It pauses while the tab is hidden
  // and backs off as items age, so a cold Render instance is not hammered.
  useEffect(() => {
    let cancelled = false;
    let timer = 0;

    const schedule = (item: InboxItem) => {
      const age = Date.now() - item.createdAt;
      const step = age < 60_000 ? POLL_STEPS[0] : age < 180_000 ? POLL_STEPS[1] : POLL_STEPS[2];
      nextPollRef.current[item.id] = Date.now() + step;
    };

    const tick = async () => {
      if (cancelled) return;
      if (document.visibilityState === "hidden") {
        timer = window.setTimeout(tick, 4000);
        return;
      }
      const now = Date.now();
      const due = itemsRef.current.filter(
        (item) => item.status === "running" && (nextPollRef.current[item.id] ?? 0) <= now,
      );
      await Promise.allSettled(
        due.map(async (item) => {
          try {
            const status = await pollItem(item);
            if (cancelled) return;
            if (status === "running") {
              schedule(item);
              return;
            }
            delete nextPollRef.current[item.id];
            setItems((prev) =>
              prev.map((entry) =>
                entry.id === item.id
                  ? {
                      ...entry,
                      status,
                      error: status === "failed" ? "The process did not finish." : undefined,
                    }
                  : entry,
              ),
            );
          } catch {
            // Network blip: try again later instead of failing the notification.
            schedule(item);
          }
        }),
      );
      if (!cancelled) timer = window.setTimeout(tick, 2500);
    };

    timer = window.setTimeout(tick, 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  return { items, track, markRead, dismiss };
}

export function toWorldItems(items: InboxItem[]): WorldInboxItem[] {
  return items.map(({ id, kind, title, status, createdAt, portal, read }) => ({
    id,
    kind,
    title,
    status,
    createdAt,
    portal,
    read,
  }));
}
