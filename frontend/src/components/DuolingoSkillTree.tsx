import { useEffect, useMemo, useState } from "react";
import type { RoadmapStepItem } from "../types/assessment";
import { safeHttpUrl } from "../utils/url";

const DONE_STATUSES = new Set(["completed_evidence_linked", "completed_self_reported"]);

interface DuolingoSkillTreeProps {
  skillName: string;
  companyName: string;
  jobTitle: string;
  steps: RoadmapStepItem[];
  busy?: boolean;
  onUpdateTask: (
    task: RoadmapStepItem,
    payload: { marking?: string; note?: string; evidenceLink?: string | null },
  ) => void | Promise<void>;
  onOpenModal?: (taskId: string) => void;
  onSubmitCapstone?: () => void;
  hasCapstoneReview?: boolean;
}

const OFFSETS = [0, -52, 48, 0, -44, 44];

function buildMicroChecklist(step: RoadmapStepItem, skillName: string): string[] {
  const tag = String(step.tag || "").toLowerCase();
  if (tag === "learn") {
    return [
      `Review core ${skillName} concepts & architecture notes`,
      step.exercise || `Run 3 hands-on starter examples locally`,
      `Write a 3-sentence summary in your own words`,
    ];
  }
  if (tag === "build") {
    return [
      `Scaffold a clean mini-feature using ${skillName}`,
      step.exercise || `Implement the core workflow and edge-case handling`,
      `Verify output with 2 sanity checks or tests`,
    ];
  }
  return [
    `Document setup, architecture, and results in README`,
    step.exercise || `Push reproducible code to a public repository`,
    `Attach your proof link below to mark evidence-linked`,
  ];
}

export function DuolingoSkillTree({
  skillName,
  companyName,
  jobTitle,
  steps,
  busy = false,
  onUpdateTask,
  onOpenModal,
  onSubmitCapstone,
  hasCapstoneReview = false,
}: DuolingoSkillTreeProps) {
  const firstIncompleteIndex = useMemo(() => {
    const idx = steps.findIndex((s) => !DONE_STATUSES.has(s.status));
    return idx >= 0 ? idx : Math.max(0, steps.length - 1);
  }, [steps]);

  const [selectedId, setSelectedId] = useState<string>(() => steps[firstIncompleteIndex]?.id ?? steps[0]?.id ?? "");
  const [checkedSubtasks, setCheckedSubtasks] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!steps.length) return;
    if (!steps.some((s) => s.id === selectedId)) {
      setSelectedId(steps[firstIncompleteIndex]?.id ?? steps[0].id);
    }
  }, [steps, selectedId, firstIncompleteIndex]);

  const activeStep = useMemo(
    () => steps.find((s) => s.id === selectedId) ?? steps[0] ?? null,
    [steps, selectedId],
  );

  const doneCount = steps.filter((s) => DONE_STATUSES.has(s.status)).length;
  const pct = steps.length ? Math.round((doneCount / steps.length) * 100) : 0;

  // Row geometry for connecting SVG curve
  const rowHeight = 132;
  const svgWidth = 340;
  const centerX = svgWidth / 2;
  const svgHeight = Math.max(180, steps.length * rowHeight);

  const checklist = activeStep ? buildMicroChecklist(activeStep, skillName) : [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left 7 cols: Duolingo-Style Winding Skill Tree */}
      <section
        className="lg:col-span-7 rounded-[16px] border p-5 sm:p-6 space-y-5"
        style={{
          backgroundColor: "var(--color-paper)",
          borderColor: "var(--color-mist)",
        }}
      >
        {/* Tree Progress Banner */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b" style={{ borderColor: "var(--color-mist)" }}>
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                style={{ backgroundColor: "var(--color-ember-50)", color: "var(--color-ember)" }}
              >
                Skill Tree · {skillName}
              </span>
              <span className="text-xs font-medium tabular-nums" style={{ color: "var(--color-positive)" }}>
                {pct}% complete
              </span>
            </div>
            <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
              Click any milestone node on the path to practice, check off tasks, or attach proof for{" "}
              <strong style={{ color: "var(--color-ink)" }}>{companyName}</strong>.
            </p>
          </div>
          <div className="text-right tabular-nums">
            <span className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
              {doneCount} / {steps.length}
            </span>
            <p className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
              nodes mastered
            </p>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="h-2 w-full rounded-full overflow-hidden" style={{ backgroundColor: "var(--color-fog)" }}>
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${pct}%`,
              backgroundColor: pct === 100 ? "var(--color-positive)" : "var(--color-ember)",
            }}
          />
        </div>

        {/* Interactive Winding Path */}
        <div className="relative py-2">
          {/* Desktop / Tablet SVG Winding Connector */}
          <svg
            className="hidden sm:block absolute left-4 top-0 pointer-events-none"
            width={svgWidth}
            height={svgHeight}
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            fill="none"
            aria-hidden="true"
          >
            {steps.map((step, idx) => {
              if (idx >= steps.length - 1) return null;
              const x1 = centerX + (OFFSETS[idx % OFFSETS.length] ?? 0);
              const y1 = idx * rowHeight + 56;
              const x2 = centerX + (OFFSETS[(idx + 1) % OFFSETS.length] ?? 0);
              const y2 = (idx + 1) * rowHeight + 56;
              const midY = (y1 + y2) / 2;
              const pathD = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
              const segDone = DONE_STATUSES.has(step.status);
              const segActive = idx === firstIncompleteIndex;

              return (
                <path
                  key={`seg-${step.id}`}
                  d={pathD}
                  stroke={segDone ? "#059669" : segActive ? "#3730A3" : "#CBD5E1"}
                  strokeWidth={segDone || segActive ? 4 : 3}
                  strokeDasharray={segDone ? undefined : "7 6"}
                  strokeLinecap="round"
                />
              );
            })}
          </svg>

          <ol className="relative z-10 space-y-4 sm:space-y-0">
            {steps.map((step, idx) => {
              const isDone = DONE_STATUSES.has(step.status);
              const isEvidence = step.status === "completed_evidence_linked";
              const isInProgress = step.status === "in_progress";
              const isNextUp = idx === firstIncompleteIndex && !isDone;
              const isSelected = step.id === activeStep?.id;
              const offset = OFFSETS[idx % OFFSETS.length] ?? 0;

              const nodeBg = isDone
                ? "#059669"
                : isNextUp || isInProgress
                  ? "#3730A3"
                  : "#FFFFFF";
              const nodeLip = isDone
                ? "#047857"
                : isNextUp || isInProgress
                  ? "#312E81"
                  : "#CBD5E1";
              const nodeBorder = isDone
                ? "#059669"
                : isNextUp || isInProgress
                  ? "#3730A3"
                  : "#CBD5E1";
              const nodeText = isDone || isNextUp || isInProgress ? "#FFFFFF" : "#475569";

              return (
                <li
                  key={step.id}
                  className="flex items-center gap-4 sm:h-[132px]"
                >
                  {/* Winding Circular Node Column */}
                  <div
                    className="relative flex items-center justify-center shrink-0 sm:w-[340px]"
                  >
                    <div
                      className="relative flex flex-col items-center transition-transform"
                      style={{
                        transform: `translateX(${offset}px)`,
                      }}
                    >
                      {isNextUp && (
                        <span
                          className="mb-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider shadow-sm animate-bounce"
                          style={{
                            backgroundColor: "#EEF2FF",
                            color: "#3730A3",
                            border: "1px solid #C7D2FE",
                          }}
                        >
                          {isInProgress ? "Continue" : "Start here"}
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => setSelectedId(step.id)}
                        aria-current={isSelected ? "step" : undefined}
                        aria-label={`Milestone ${idx + 1}: ${step.title}`}
                        className="relative w-[68px] h-[68px] rounded-full flex items-center justify-center font-semibold text-base cursor-pointer transition-transform hover:scale-105 active:translate-y-0.5"
                        style={{
                          backgroundColor: nodeBg,
                          color: nodeText,
                          border: `2px solid ${nodeBorder}`,
                          boxShadow: isSelected
                            ? `0 5px 0 ${nodeLip}, 0 0 0 6px rgba(55, 48, 163, 0.16)`
                            : `0 5px 0 ${nodeLip}`,
                        }}
                      >
                        {isDone ? (
                          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path
                              d="M5 12.5 9.5 17 19 7"
                              stroke="currentColor"
                              strokeWidth="2.6"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        ) : step.isCapstone ? (
                          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path
                              d="M12 3l2.6 5.3 5.9.8-4.2 4.1 1 5.8-5.3-2.8-5.3 2.8 1-5.8-4.2-4.1 5.9-.8L12 3z"
                              stroke="currentColor"
                              strokeWidth="1.9"
                              strokeLinejoin="round"
                            />
                          </svg>
                        ) : (
                          <span className="tabular-nums text-sm font-bold">0{idx + 1}</span>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Branch Label Card */}
                  <button
                    type="button"
                    onClick={() => setSelectedId(step.id)}
                    className="flex-1 min-w-0 text-left rounded-[14px] border p-3.5 transition-all cursor-pointer"
                    style={{
                      backgroundColor: isSelected ? "#EEF2FF" : "#FFFFFF",
                      borderColor: isSelected ? "#3730A3" : "#E2E8F0",
                      boxShadow: isSelected ? "0 8px 20px -10px rgba(55, 48, 163, 0.25)" : "none",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-[10px] font-semibold uppercase tracking-wider"
                        style={{
                          color: step.isCapstone ? "#059669" : "#3730A3",
                        }}
                      >
                        {step.isCapstone ? "Capstone · Proof" : step.tag}
                      </span>
                      <span className="text-[11px] tabular-nums" style={{ color: "var(--color-pewter)" }}>
                        {step.estHours}h
                      </span>
                    </div>
                    <p className="text-sm font-semibold mt-0.5 truncate" style={{ color: "var(--color-ink)" }}>
                      {step.title}
                    </p>
                    <p className="text-xs line-clamp-1 mt-0.5" style={{ color: "var(--color-graphite)" }}>
                      {step.topic}
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                        style={{
                          backgroundColor: isDone ? "#ECFDF5" : isInProgress ? "#FFFBEB" : "#F1F5F9",
                          color: isDone ? "#059669" : isInProgress ? "#B45309" : "#475569",
                        }}
                      >
                        {isEvidence
                          ? "✓ Evidence linked"
                          : isDone
                            ? "✓ Completed"
                            : isInProgress
                              ? "In progress"
                              : "Ready to start"}
                      </span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      {/* Right 5 cols: Interactive Node Lesson & Progress Inspector */}
      <aside className="lg:col-span-5 lg:sticky lg:top-24">
        {activeStep && (() => {
          const isStepDone = DONE_STATUSES.has(activeStep.status);
          const checkedCount = checklist.filter((_, i) => checkedSubtasks[`${activeStep.id}:${i}`]).length;

          return (
            <div
              className="rounded-[16px] border p-5 sm:p-6 space-y-5"
              style={{
                backgroundColor: "var(--color-paper)",
                borderColor: "var(--color-mist)",
              }}
            >
              {/* Header */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-[11px] font-semibold uppercase tracking-[0.06em]"
                    style={{ color: isStepDone ? "var(--color-positive)" : "var(--color-ember)" }}
                  >
                    {activeStep.isCapstone ? "Capstone Milestone" : `${activeStep.tag} Milestone`} · {activeStep.estHours}h
                  </span>
                  {onOpenModal && (
                    <button
                      type="button"
                      onClick={() => onOpenModal(activeStep.id)}
                      className="text-xs font-medium underline underline-offset-2 cursor-pointer"
                      style={{ color: "var(--color-graphite)" }}
                    >
                      Full view
                    </button>
                  )}
                </div>
                <h2 className="text-lg font-semibold leading-snug" style={{ color: "var(--color-ink)" }}>
                  {activeStep.title}
                </h2>
                <p className="text-xs leading-relaxed max-w-[65ch]" style={{ color: "var(--color-graphite)" }}>
                  {activeStep.advice || activeStep.topic}
                </p>
              </div>

              {/* Deliverable / Target Outcome */}
              <div
                className="rounded-[12px] border p-3.5 space-y-1"
                style={{ backgroundColor: "var(--color-warm-fog)", borderColor: "var(--color-mist)" }}
              >
                <p className="text-[10px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-pewter)" }}>
                  Target outcome for {jobTitle}
                </p>
                <p className="text-xs leading-relaxed" style={{ color: "var(--color-ink)" }}>
                  {activeStep.milestone}
                </p>
                {onSubmitCapstone && (activeStep.isCapstone || activeStep.phase.toLowerCase() === "prove") && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={onSubmitCapstone}
                      className="btn-glass-primary rounded-[10px] px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
                    >
                      {hasCapstoneReview || activeStep.status === "completed_evidence_linked"
                        ? "View capstone review"
                        : "Submit capstone (optional)"}
                    </button>
                  </div>
                )}
              </div>

              {/* Interactive Micro-Checklist */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                    Practice checklist
                  </p>
                  <span className="text-[11px] tabular-nums" style={{ color: checkedCount === checklist.length ? "var(--color-positive)" : "var(--color-pewter)" }}>
                    {checkedCount}/{checklist.length} done
                  </span>
                </div>
                <div className="space-y-1.5">
                  {checklist.map((item, cIdx) => {
                    const key = `${activeStep.id}:${cIdx}`;
                    const checked = Boolean(checkedSubtasks[key]);
                    return (
                      <label
                        key={key}
                        className="flex items-start gap-2.5 rounded-[10px] border px-3 py-2 text-xs cursor-pointer transition-colors"
                        style={{
                          backgroundColor: checked ? "var(--color-positive-50)" : "var(--color-paper)",
                          borderColor: checked ? "var(--color-positive-100)" : "var(--color-mist)",
                          color: checked ? "var(--color-positive)" : "var(--color-graphite)",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setCheckedSubtasks((prev) => ({ ...prev, [key]: e.target.checked }))
                          }
                          className="mt-0.5 accent-[var(--color-positive)]"
                        />
                        <span className={checked ? "line-through opacity-85" : ""}>{item}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Learning Resources (inline preview) */}
              {activeStep.links && activeStep.links.length > 0 && (
                <div className="space-y-2 pt-2 border-t" style={{ borderColor: "var(--color-fog)" }}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                      Resources
                    </p>
                    {activeStep.links.length > 2 && onOpenModal && (
                      <button
                        type="button"
                        onClick={() => onOpenModal(activeStep.id)}
                        className="text-[11px] font-medium underline underline-offset-2 cursor-pointer"
                        style={{ color: "var(--color-ember)" }}
                      >
                        +{activeStep.links.length - 2} more
                      </button>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    {activeStep.links.slice(0, 2).map((link, lIdx) => (
                      <a
                        key={link.id || `${link.url}-${lIdx}`}
                        href={safeHttpUrl(link.url)}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between gap-2 rounded-[10px] border px-3 py-2 text-xs transition-colors hover:underline underline-offset-2"
                        style={{
                          backgroundColor: "var(--color-warm-fog)",
                          borderColor: "var(--color-mist)",
                          color: "var(--color-ink)",
                        }}
                      >
                        <span className="truncate font-medium">{link.title}</span>
                        <span className="shrink-0 text-[11px]" style={{ color: "var(--color-ember)" }}>
                          Open ↗
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {/* Quick Status Actions */}
              <div className="space-y-2 pt-2 border-t" style={{ borderColor: "var(--color-fog)" }}>
                <p className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                  Node progress
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      await onUpdateTask(activeStep, { marking: "already_know" });
                      const currentIdx = steps.findIndex((s) => s.id === activeStep.id);
                      const nextStep =
                        steps.slice(currentIdx + 1).find((s) => !DONE_STATUSES.has(s.status)) ??
                        steps.find((s) => s.id !== activeStep.id && !DONE_STATUSES.has(s.status));
                      if (nextStep) setSelectedId(nextStep.id);
                    }}
                    className="btn-glass-emerald rounded-[10px] px-3 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {isStepDone ? "✓ Completed" : "✓ Mark completed"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onUpdateTask(activeStep, { marking: "not_sure" })}
                    className="rounded-[10px] border px-3 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors"
                    style={{
                      backgroundColor: activeStep.status === "in_progress" ? "var(--color-warning-50)" : "var(--color-paper)",
                      borderColor: activeStep.status === "in_progress" ? "var(--color-warning-100)" : "var(--color-mist)",
                      color: "var(--color-warning)",
                    }}
                  >
                    In progress
                  </button>
                </div>
                {isStepDone && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onUpdateTask(activeStep, { marking: "need_study" })}
                    className="text-[11px] underline underline-offset-2 cursor-pointer"
                    style={{ color: "var(--color-pewter)" }}
                  >
                    Reset to Needs study
                  </button>
                )}
              </div>
            </div>
          );
        })()}
      </aside>
    </div>
  );
}
