import { useEffect, useRef, useState } from "react";
import {
  PORTALS,
  PORTAL_KEYS,
  readWorldResumeState,
  type PortalKey,
} from "../world/portals";
import "./world.css";

interface WorldPageProps {
  onExit: () => void;
  onEnterPortal: (portal: PortalKey) => void;
}

interface WorldBridgeMessage {
  type?: string;
  portal?: string;
  step?: number;
}

// The campus talks to the backend from a same-origin path when VITE_API_URL is
// unset (Vite proxy / Vercel rewrite). Point it at the API origin explicitly
// when one is configured, so the multiplayer WebSocket also works in production.
const API_ORIGIN = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");
const worldParams = new URLSearchParams();
if (API_ORIGIN) worldParams.set("api", API_ORIGIN);
// ?name=Alice on /world gives this visitor a readable name in the shared room.
const outerName = new URLSearchParams(window.location.search).get("name");
if (outerName) worldParams.set("name", outerName);
const WORLD_SRC = `/campus/index.html${worldParams.size ? `?${worldParams}` : ""}`;

export function WorldPage({ onExit, onEnterPortal }: WorldPageProps) {
  const [worldKey, setWorldKey] = useState(0);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [activePortal, setActivePortal] = useState<PortalKey | null>(null);
  const [resume, setResume] = useState(readWorldResumeState);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const readyRef = useRef(false);

  const activeDefinition = activePortal ? PORTALS[activePortal] : null;

  const sendToWorld = (message: Record<string, unknown>) => {
    const target = iframeRef.current?.contentWindow;
    if (!target) return;
    try {
      target.postMessage(message, window.location.origin);
    } catch {
      target.postMessage(message, "*");
    }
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

      if (data.type === "plotos:exit-world") {
        onExit();
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onEnterPortal, onExit]);

  // If the world never announces itself, offer a calm fallback instead of a
  // blank iframe. The world can still be retried without losing the app state.
  useEffect(() => {
    readyRef.current = false;
    setReady(false);
    setFailed(false);
    const timer = window.setTimeout(() => {
      if (!readyRef.current) setFailed(true);
    }, 18000);
    return () => window.clearTimeout(timer);
  }, [worldKey]);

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

  const enterPortal = (key: PortalKey) => {
    setActivePortal(null);
    sendToWorld({ type: "plotos:enter-portal", portal: key });
    onEnterPortal(key);
  };

  const openPortal = (key: PortalKey) => {
    setResume(readWorldResumeState());
    setActivePortal(key);
  };

  return (
    <div className="world-shell">
      <iframe
        key={worldKey}
        ref={iframeRef}
        className="world-frame"
        src={WORLD_SRC}
        title="Plotos 3D Career Campus"
        allow="fullscreen; xr-spatial-tracking"
        onError={() => setFailed(true)}
      />

      {!ready && !failed && (
        <div className="world-loading" role="status" aria-live="polite">
          <span className="world-spinner" aria-hidden="true" />
          <p>Loading the 3D campus…</p>
          <small>Fetching buildings, sky and shaders.</small>
        </div>
      )}

      {failed && (
        <div className="world-fallback" role="alert">
          <h2>The 3D campus could not finish loading.</h2>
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
              Plotos campus portal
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
