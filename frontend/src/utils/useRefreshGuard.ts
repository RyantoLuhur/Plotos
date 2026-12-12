import { useEffect } from "react";

/**
 * Ask the browser to confirm a reload/close while work the user cannot recover
 * is still running. The prompt copy is browser-owned; only the native dialog is
 * possible. Confirming the dialog reloads the document, and App resets every
 * session plus the Messages inbox on load.
 */
export function useRefreshGuard(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [active]);
}
