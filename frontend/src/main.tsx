import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { SlowStartBanner } from "./components/SlowStartBanner";
import "./index.css";

const App = lazy(() => import("./App").then((m) => ({ default: m.App })));

const AccountPage = lazy(() =>
  import("./pages/AccountPage").then((m) => ({ default: m.AccountPage })),
);

const normalizedPath = window.location.pathname.replace(/\/+$/, "") || "/";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <SlowStartBanner />
      {normalizedPath === "/account" ? (
        <Suspense fallback={<div className="min-h-screen" />}>
          <AccountPage />
        </Suspense>
      ) : (
        <Suspense fallback={<div className="min-h-screen" />}>
          <App />
        </Suspense>
      )}
    </ErrorBoundary>
  </StrictMode>,
);
