import { getAccountId } from "../api/client";
import { PlotosMark } from "./PlotosMark";
import { readMaxStep } from "../world/portals";
interface WorkspaceStepperProps {
  currentStep: 1 | 2 | 3 | 4 | 5;
  onNavigateStep?: (step: 1 | 2 | 3 | 4 | 5) => void;
  onBackHome: () => void;
}

const STEPS = [
  { num: 1, label: "Intake" },
  { num: 2, label: "Confirm" },
  { num: 3, label: "Ranked Jobs" },
  { num: 4, label: "Gaps" },
  { num: 5, label: "Roadmap" },
] as const;

export function WorkspaceStepper({
  currentStep,
  onNavigateStep,
  onBackHome,
}: WorkspaceStepperProps) {
  const embedded = typeof window !== "undefined" && window.self !== window.top;
  const steps = STEPS;
  const maxStep = Math.max(currentStep, readMaxStep());

  return (
    <header
      className="sticky top-0 z-30 border-b"
      style={{
        backgroundColor: "var(--color-paper)",
        borderColor: "var(--color-mist)",
      }}
    >
      <div className="max-w-[1200px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBackHome}
          className="flex items-center gap-2 text-sm sm:text-base font-semibold tracking-tight cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-offset-4"
          style={{ color: "var(--color-ink)", outlineColor: "var(--color-ember)" }}
        >
          <PlotosMark />
          <span className="workspace-wordmark">plotos</span>
        </button>

        {/* Desktop Stepper */}
        <nav aria-label="Assessment steps" className="hidden md:flex items-center gap-2">
          {steps.map((step, idx) => {
            const isActive = step.num === currentStep;
            const isDone = step.num < currentStep;
            const isVisited = !isActive && step.num <= maxStep;
            const canClick = isVisited && Boolean(onNavigateStep);

            return (
              <div key={step.num} className="flex items-center gap-2">
                {canClick ? (
                  <button
                    type="button"
                    onClick={() => onNavigateStep?.(step.num)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] text-xs font-medium transition-colors cursor-pointer hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2"
                    style={{
                      color: "var(--color-ink)",
                      outlineColor: "var(--color-ember)",
                    }}
                  >
                    <span
                      className="tabular-nums text-[11px] font-semibold"
                      style={{ color: isDone ? "var(--color-positive)" : "var(--color-ember)" }}
                    >
                      {isDone ? `✓ 0${step.num}` : `0${step.num}`}
                    </span>
                    <span>{step.label}</span>
                  </button>
                ) : (
                  <div
                    aria-current={isActive ? "step" : undefined}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium"
                    style={{
                      backgroundColor: isActive ? "var(--color-ember)" : "transparent",
                      color: isActive ? "#FFFFFF" : "var(--color-steel)",
                    }}
                  >
                    <span className="tabular-nums text-[11px]">0{step.num}</span>
                    <span>{step.label}</span>
                  </div>
                )}
                {idx < steps.length - 1 && (
                  <span className="text-xs" style={{ color: "var(--color-mist)" }} aria-hidden="true">
                    /
                  </span>
                )}
              </div>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          <a
            href="/account"
            className="text-xs font-medium px-3 py-2 rounded-[12px] border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{
              backgroundColor: "var(--color-fog)",
              borderColor: "var(--color-mist)",
              color: "var(--color-graphite)",
              outlineColor: "var(--color-ember)",
            }}
          >
            {getAccountId() ? "My workspace" : "Sign in"}
          </a>
          {!embedded && (
            <button
              type="button"
              onClick={onBackHome}
              className="text-xs font-medium px-3.5 py-2 rounded-[12px] border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{
                backgroundColor: "var(--color-paper)",
                borderColor: "var(--color-mist)",
                color: "var(--color-ink)",
                outlineColor: "var(--color-ember)",
              }}
            >
              Back to Overview
            </button>
          )}
        </div>
      </div>

      {/* Compact Interactive Stepper (mobile + 3D World modal iframe) */}
      <nav
        aria-label="Assessment steps"
        className="flex md:hidden items-center gap-1.5 overflow-x-auto px-4 py-2 border-t"
        style={{ borderColor: "var(--color-mist)", backgroundColor: "var(--color-fog)" }}
      >
        {steps.map((step, idx) => {
          const isActive = step.num === currentStep;
          const isDone = step.num < currentStep;
          const canClick = !isActive && step.num <= maxStep && Boolean(onNavigateStep);

          return (
            <div key={step.num} className="flex items-center gap-1.5 shrink-0">
              {canClick ? (
                <button
                  type="button"
                  onClick={() => onNavigateStep?.(step.num)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap cursor-pointer border transition-colors"
                  style={{
                    backgroundColor: "var(--color-paper)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-ink)",
                  }}
                >
                  <span
                    className="tabular-nums text-[11px] font-semibold"
                    style={{ color: isDone ? "var(--color-positive)" : "var(--color-ember)" }}
                  >
                    {isDone ? `✓ 0${step.num}` : `0${step.num}`}
                  </span>
                  <span>{step.label}</span>
                </button>
              ) : (
                <div
                  aria-current={isActive ? "step" : undefined}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap"
                  style={{
                    backgroundColor: isActive ? "var(--color-ember)" : "transparent",
                    color: isActive ? "#FFFFFF" : "var(--color-steel)",
                  }}
                >
                  <span className="tabular-nums text-[11px]">0{step.num}</span>
                  <span>{step.label}</span>
                </div>
              )}
              {idx < steps.length - 1 && (
                <span className="text-[11px]" style={{ color: "var(--color-mist)" }} aria-hidden="true">
                  /
                </span>
              )}
            </div>
          );
        })}
      </nav>
    </header>
  );
}
