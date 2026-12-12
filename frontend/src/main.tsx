import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { SlowStartBanner } from "./components/SlowStartBanner";
import "./index.css";

const AccountPage = lazy(() =>
  import("./pages/AccountPage").then((m) => ({ default: m.AccountPage })),
);

const normalizedPath = window.location.pathname.replace(/\/+$/, "") || "/";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SlowStartBanner />
    {normalizedPath === "/account" ? (
      <Suspense fallback={<div className="min-h-screen" />}>
        <AccountPage />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
