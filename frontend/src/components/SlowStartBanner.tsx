import { useEffect, useState } from "react";
import { AWAKE_EVENT, prewarmServer, SLOW_START_EVENT } from "../api/client";

/**
 * Wakes the server on mount and, if the first request is still pending after a
 * few seconds, says so. One banner for every route, so a cold start never looks
 * like a dead page.
 */
export function SlowStartBanner() {
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const show = () => setSlow(true);
    const hide = () => setSlow(false);
    window.addEventListener(SLOW_START_EVENT, show);
    window.addEventListener(AWAKE_EVENT, hide);
    void prewarmServer();
    return () => {
      window.removeEventListener(SLOW_START_EVENT, show);
      window.removeEventListener(AWAKE_EVENT, hide);
    };
  }, []);

  if (!slow) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: "fixed",
        bottom: 16,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        gap: 8,
        maxWidth: "calc(100vw - 32px)",
        padding: "10px 14px",
        borderRadius: 999,
        border: "1px solid var(--color-mist)",
        background: "var(--color-paper)",
        color: "var(--color-ink)",
        fontSize: 13,
        boxShadow: "0 6px 20px rgba(15, 23, 42, 0.12)",
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 8,
          height: 8,
          borderRadius: "50%",
          background: "var(--color-warning)",
          flex: "none",
        }}
      />
      Waking the server — about a minute. Your request stays queued.
    </div>
  );
}
