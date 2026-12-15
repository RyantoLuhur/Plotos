import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { prewarmServer } from "../api/client";
import {
  PORTALS,
  PORTAL_KEYS,
  readWorldResumeState,
  type PortalKey,
} from "../world/portals";
import type { WorldInboxItem } from "../inbox/useInbox";
import "./world.css";

interface WorldPageProps {
  onExit: () => void;
  onEnterPortal: (portal: PortalKey) => void;
  inboxItems?: WorldInboxItem[];
  onInboxRead?: (id: string) => void;
}

interface WorldBridgeMessage {
  type?: string;
  portal?: string;
  step?: number;
  id?: string;
}

// The campus talks to the backend from a same-origin path when VITE_API_URL is
// unset (Vite proxy / Vercel rewrite). Point it at the API origin explicitly
// when one is configured, so the multiplayer WebSocket also works in production.
const API_ORIGIN = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");
if (API_ORIGIN && typeof window !== "undefined") {
  window.__PLOTOS_API_ORIGIN__ = API_ORIGIN;
}
const NAME_KEY = "plotos:name";
const MAX_NAME = 24;

function readStoredName(): string {
  try {
    return (window.localStorage.getItem(NAME_KEY) ?? "").trim().slice(0, MAX_NAME);
  } catch {
    return "";
  }
}

// ?name=Alice on /world lets a link set the name and skip the prompt.
const queryName = (new URLSearchParams(window.location.search).get("name") ?? "")
  .trim()
  .slice(0, MAX_NAME);

export function WorldPage({ onExit, onEnterPortal, inboxItems, onInboxRead }: WorldPageProps) {
  const [worldKey, setWorldKey] = useState(0);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [activePortal, setActivePortal] = useState<PortalKey | null>(null);
  const [resume, setResume] = useState(readWorldResumeState);
  const [playerName, setPlayerName] = useState(queryName || readStoredName());
  const [nameConfirmed, setNameConfirmed] = useState(Boolean(queryName));
  const [nameError, setNameError] = useState("");
  const nameInputRef = useRef<HTMLInputElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const readyRef = useRef(false);

  const activeDefinition = activePortal ? PORTALS[activePortal] : null;

  useEffect(() => {
    void prewarmServer();
  }, []);

  const worldSrc = useMemo(() => {
    const params = new URLSearchParams();
    if (API_ORIGIN) params.set("api", API_ORIGIN);
    if (nameConfirmed && playerName.trim()) params.set("name", playerName.trim());
    return `/campus/index.html${params.size ? `?${params}` : ""}`;
  }, [nameConfirmed, playerName]);

  const sendToWorld = (message: Record<string, unknown>) => {
    const target = iframeRef.current?.contentWindow;
    if (!target) return;
    target.postMessage(message, window.location.origin);
  };

  // Receive portal + readiness events from the embedded 3D world.
  useEffect(() => {
    const onMessage = (event: MessageEvent<WorldBridgeMessage>) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (event.origin !== window.location.origin) return;
      const data = event.data;
      if (!data || typeof data !== "object") return;

      if (data.type === "plotos:ready") {
        readyRef.current = true;
        setReady(true);
        setFailed(false);
        const nextResume = readWorldResumeState();
        setResume(nextResume);
        sendToWorld({ type: "plotos:state", state: nextResume });
        sendToWorld({ type: "plotos:inbox", items: inboxItems ?? [] });
        return;
      }

      if (data.type === "plotos:open-portal") {
        const key = data.portal as PortalKey;
        if (key && key in PORTALS) {
          setResume(readWorldResumeState());
          setActivePortal(key);
        }
        return;
      }

      if (data.type === "plotos:enter-portal") {
        const key = data.portal as PortalKey;
        if (key && key in PORTALS) {
          setActivePortal(null);
          onEnterPortal(key);
        }
        return;
      }

      if (data.type === "plotos:inbox-read") {
        if (typeof data.id === "string") onInboxRead?.(data.id);
        return;
      }

      if (data.type === "plotos:exit-world") {
        onExit();
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onEnterPortal, onExit, onInboxRead, inboxItems]);

  // If the world never announces itself, offer a calm fallback instead of a
  // blank iframe. The world can still be retried without losing the app state.
  useEffect(() => {
    if (!nameConfirmed) return;
    readyRef.current = false;
    setReady(false);
    setFailed(false);
    const timer = window.setTimeout(() => {
      if (!readyRef.current) setFailed(true);
    }, 60000);
    return () => window.clearTimeout(timer);
  }, [worldKey, nameConfirmed]);

  // Keep the modal keyboard-safe: focus the close button, close on Escape.
  useEffect(() => {
    if (!activePortal) return;
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setActivePortal(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activePortal]);

  // Refresh resume metadata whenever the page regains focus (a visitor may have
  // returned from a portal in another tab).
  useEffect(() => {
    const refresh = () => {
      const next = readWorldResumeState();
      setResume(next);
      sendToWorld({ type: "plotos:state", state: next });
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  // Push the per-visitor inbox and latest resume state into the world whenever it changes.
  useEffect(() => {
    if (!ready) return;
    const next = readWorldResumeState();
    setResume(next);
    sendToWorld({ type: "plotos:state", state: next });
    sendToWorld({ type: "plotos:inbox", items: inboxItems ?? [] });
    // sendToWorld only reads the iframe ref, so it does not need to be a dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, inboxItems]);

  const enterPortal = (key: PortalKey) => {
    setActivePortal(null);
    sendToWorld({ type: "plotos:enter-portal", portal: key });
    onEnterPortal(key);
  };

  const openPortal = (key: PortalKey) => {
    setResume(readWorldResumeState());
    setActivePortal(key);
  };

  const confirmName = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = playerName.trim().slice(0, MAX_NAME);
    if (!trimmed) {
      setNameError("Please enter a display name to enter the world.");
      nameInputRef.current?.focus();
      return;
    }
    setNameError("");
    setPlayerName(trimmed);
    try {
      window.localStorage.setItem(NAME_KEY, trimmed);
    } catch {
      // Private mode: the name still reaches the world through ?name=.
    }
    setNameConfirmed(true);
  };

  return (
    <div className="world-shell">
      {nameConfirmed && (
        <iframe
          key={worldKey}
          ref={iframeRef}
          className="world-frame"
          src={worldSrc}
          title="Plotos 3D World"
          allow="fullscreen; xr-spatial-tracking"
          onError={() => setFailed(true)}
        />
      )}

      {nameConfirmed && !ready && !failed && (
        <div className="world-loading" role="status" aria-live="polite">
          <span className="world-spinner" aria-hidden="true" />
          <p>Loading the 3D world…</p>
          <small>Fetching buildings, sky and shaders.</small>
        </div>
      )}

      {nameConfirmed && failed && (
        <div className="world-fallback" role="alert">
          <h2>The 3D world could not finish loading.</h2>
          <p>
            Your assessment is safe. Open any building directly, or reload the
            world once the connection is stable.
          </p>
          <div className="world-fallback-actions">
            <button type="button" className="world-primary" onClick={() => setWorldKey((value) => value + 1)}>
              Try again
            </button>
            {PORTAL_KEYS.map((key) => (
              <button key={key} type="button" className="world-ghost" onClick={() => openPortal(key)}>
                {PORTALS[key].label}
              </button>
            ))}
          </div>
        </div>
      )}

      {!nameConfirmed && (
        <div className="world-name-layer">
          <form
            className="world-name-card"
            onSubmit={confirmName}
            aria-labelledby="world-name-title"
            aria-describedby="world-name-hint"
          >
            <span className="world-modal-kicker">Plotos 3D world</span>
            <h2 id="world-name-title">What should visitors call you?</h2>
            <p id="world-name-hint">
              Your display name floats above your avatar while you explore the
              shared world. You can use your real name or a nickname.
            </p>

            <label className="world-name-field" htmlFor="world-name-input">
              <span>Display name</span>
              <input
                id="world-name-input"
                ref={nameInputRef}
                autoFocus
                type="text"
                name="display-name"
                value={playerName}
                onChange={(event) => {
                  setPlayerName(event.target.value.slice(0, MAX_NAME));
                  if (nameError) setNameError("");
                }}
                maxLength={MAX_NAME}
                autoComplete="nickname"
                spellCheck={false}
                placeholder="e.g. Aisyah"
                aria-invalid={Boolean(nameError)}
                aria-describedby={nameError ? "world-name-error" : undefined}
              />
            </label>

            <div className="world-name-meta">
              <small>{playerName.trim().length}/{MAX_NAME} characters</small>
              {nameError && (
                <small id="world-name-error" className="world-name-error" role="alert">
                  {nameError}
                </small>
              )}
            </div>

            <div className="world-modal-actions">
              <button type="submit" className="world-primary">
                Enter the world <span aria-hidden="true">→</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {activeDefinition && (
        <div className="world-modal-layer" onMouseDown={() => setActivePortal(null)}>
          <section
            className="world-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="world-modal-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button
              ref={closeButtonRef}
              type="button"
              className="world-modal-close"
              aria-label="Close building dialog"
              onClick={() => setActivePortal(null)}
            >
              <span aria-hidden="true">×</span>
            </button>

            <span className="world-modal-kicker" style={{ color: activeDefinition.accent }}>
              Plotos 3D world
            </span>
            <h2 id="world-modal-title">{activeDefinition.label}</h2>
            <p>{activeDefinition.description}</p>

            <dl className="world-modal-meta">
              <div>
                <dt>Destination</dt>
                <dd>{activeDefinition.route}</dd>
              </div>
              <div>
                <dt>Your progress</dt>
                <dd>{activeDefinition.key === "hub" ? resume.resumeLabel : "Workspace data stays in sync"}</dd>
              </div>
            </dl>

            <div className="world-modal-actions">
              <button type="button" className="world-primary" onClick={() => enterPortal(activeDefinition.key)}>
                Enter {activeDefinition.label} <span aria-hidden="true">→</span>
              </button>
              <button type="button" className="world-ghost" onClick={() => setActivePortal(null)}>
                Not now
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
