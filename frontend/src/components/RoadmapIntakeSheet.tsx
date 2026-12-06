import { useEffect, useMemo, useState, type ReactNode } from "react";
import type {
  LearnerContext,
  LearnerGoal,
  LearnerPreferences,
  LearningStyle,
} from "../types/assessment";

interface RoadmapIntakeSheetProps {
  open: boolean;
  skillName: string;
  jobTitle?: string;
  currentLevel?: string;
  targetLevel?: string;
  initial?: LearnerContext | null;
  preferences?: LearnerPreferences | null;
  busy?: boolean;
  error?: string;
  onSkip: () => void;
  onGenerate: (context: LearnerContext) => void;
}

const GOAL_OPTIONS: Array<{ value: LearnerGoal; label: string }> = [
  { value: "pass_interview", label: "Pass interviews" },
  { value: "portfolio", label: "Build a portfolio piece" },
  { value: "close_gap", label: "Close a course/skill gap" },
  { value: "exploring", label: "Just exploring" },
];

const STYLE_OPTIONS: Array<{ value: LearningStyle; label: string }> = [
  { value: "video", label: "Video" },
  { value: "docs", label: "Docs & articles" },
  { value: "hands_on", label: "Hands-on projects" },
  { value: "interactive", label: "Interactive courses" },
];

const FOCUS_MAX = 140;

function Chip({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "accent" }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap"
      style={
        tone === "accent"
          ? {
              backgroundColor: "var(--color-ember-50)",
              border: "1px solid var(--color-ember-100)",
              color: "var(--color-ember)",
            }
          : {
              backgroundColor: "var(--color-canvas)",
              border: "1px solid var(--color-mist)",
              color: "var(--color-graphite)",
            }
      }
    >
      {children}
    </span>
  );
}

function QuestionLabel({ index, children }: { index: number; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2 mb-2.5">
      <span
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums"
        style={{ backgroundColor: "var(--color-ember-50)", color: "var(--color-ember)" }}
      >
        {index}
      </span>
      <span className="text-[13px] font-semibold" style={{ color: "var(--color-ink)" }}>
        {children}
      </span>
    </div>
  );
}

function OptionPill({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className="rounded-[10px] px-3 py-2 text-left text-xs font-medium transition-colors cursor-pointer"
      style={{
        backgroundColor: active ? "var(--color-ember-50)" : "var(--color-paper)",
        border: `1px solid ${active ? "var(--color-ember)" : "var(--color-mist)"}`,
        color: active ? "var(--color-ember)" : "var(--color-ink)",
        boxShadow: active ? "inset 0 0 0 1px var(--color-ember)" : "none",
      }}
    >
      {children}
    </button>
  );
}

export function RoadmapIntakeSheet({
  open,
  skillName,
  jobTitle = "",
  currentLevel = "None",
  targetLevel = "Intermediate",
  initial = null,
  preferences = null,
  busy = false,
  error = "",
  onSkip,
  onGenerate,
}: RoadmapIntakeSheetProps) {
  const [goal, setGoal] = useState<LearnerGoal | null>(null);
  const [styles, setStyles] = useState<LearningStyle[]>([]);
  const [hours, setHours] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [focusNote, setFocusNote] = useState("");
  const [freeOnly, setFreeOnly] = useState(true);

  useEffect(() => {
    if (!open) return;
    setGoal(initial?.goal ?? null);
    setStyles(initial?.learningStyle?.length ? initial.learningStyle : preferences?.learningStyle ?? []);
    setHours(initial?.hoursPerWeek != null ? String(initial.hoursPerWeek) : "");
    setTargetDate(initial?.targetDate ?? "");
    setFocusNote(initial?.focusNote ?? "");
    setFreeOnly(initial?.freeOnly ?? preferences?.freeOnly ?? true);
  }, [open, initial, preferences]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onSkip();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onSkip]);

  const hoursHint = useMemo(() => {
    if (!hours.trim()) return "Leave blank to use your existing default.";
    const value = Number(hours);
    if (!Number.isFinite(value) || value < 1 || value > 80 || !Number.isInteger(value)) {
      return "Enter a whole number from 1 to 80; invalid values are ignored.";
    }
    return `${value} hours per week`;
  }, [hours]);

  if (!open) return null;

  const toggleStyle = (style: LearningStyle) => {
    setStyles((current) => {
      if (current.includes(style)) return current.filter((item) => item !== style);
      if (current.length >= 2) return current;
      return [...current, style];
    });
  };

  const handleGenerate = () => {
    const parsedHours = hours.trim() ? Number(hours) : NaN;
    const validHours =
      Number.isInteger(parsedHours) && parsedHours >= 1 && parsedHours <= 80
        ? parsedHours
        : null;
    onGenerate({
      goal,
      learningStyle: styles,
      hoursPerWeek: validHours,
      targetDate: targetDate.trim() || null,
      freeOnly,
      focusNote: focusNote.slice(0, FOCUS_MAX),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-6"
      style={{ backgroundColor: "rgba(15, 23, 42, 0.45)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="roadmap-intake-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onSkip();
      }}
    >
      <div
        className="w-full sm:max-w-[560px] max-h-[92vh] overflow-y-auto rounded-t-[22px] sm:rounded-[20px] shadow-2xl"
        style={{ backgroundColor: "var(--color-paper)", border: "1px solid var(--color-mist)" }}
      >
        {/* Drag handle (mobile) */}
        <div className="sm:hidden flex justify-center pt-3">
          <span className="h-1 w-10 rounded-full" style={{ backgroundColor: "var(--color-mist)" }} />
        </div>

        <div className="px-5 sm:px-7 pt-5 pb-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p
                className="text-[10px] font-semibold uppercase tracking-[0.14em]"
                style={{ color: "var(--color-ember)" }}
              >
                Roadmap intake
              </p>
              <h2
                id="roadmap-intake-title"
                className="mt-1 text-[20px] leading-tight font-semibold"
                style={{ color: "var(--color-ink)" }}
              >
                Shape your {skillName} plan
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                Every question is optional. Skip and we will build the same roadmap as before.
              </p>
            </div>
            <button
              type="button"
              onClick={onSkip}
              disabled={busy}
              aria-label="Close intake"
              className="shrink-0 rounded-full p-1.5 cursor-pointer transition-colors disabled:opacity-50"
              style={{ color: "var(--color-steel)" }}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <Chip tone="accent">{skillName}</Chip>
            <Chip>
              {currentLevel || "None"} <span style={{ color: "var(--color-steel)" }}>→</span> {targetLevel || "Intermediate"}
            </Chip>
            <Chip>Data Interval</Chip>
          </div>
        </div>

        <div className="px-5 sm:px-7 pb-5 space-y-5">
          {/* Q1 */}
          <section>
            <QuestionLabel index={1}>What do you need this roadmap for?</QuestionLabel>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {GOAL_OPTIONS.map((option) => (
                <OptionPill
                  key={option.value}
                  active={goal === option.value}
                  onClick={() => setGoal((current) => (current === option.value ? null : option.value))}
                >
                  {option.value === "pass_interview" && jobTitle
                    ? `Pass interviews for ${jobTitle}`
                    : option.label}
                </OptionPill>
              ))}
            </div>
          </section>

          {/* Q2 */}
          <section>
            <QuestionLabel index={2}>How do you learn best?</QuestionLabel>
            <div className="grid grid-cols-2 gap-2">
              {STYLE_OPTIONS.map((option) => (
                <OptionPill
                  key={option.value}
                  active={styles.includes(option.value)}
                  onClick={() => toggleStyle(option.value)}
                >
                  {option.label}
                </OptionPill>
              ))}
            </div>
            <p className="mt-1.5 text-[11px]" style={{ color: "var(--color-steel)" }}>
              Pick up to two.
            </p>
          </section>

          {/* Q3 */}
          <section>
            <QuestionLabel index={3}>How much time do you have?</QuestionLabel>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium" style={{ color: "var(--color-graphite)" }}>
                  Hours per week
                </span>
                <input
                  type="number"
                  min={1}
                  max={80}
                  step={1}
                  inputMode="numeric"
                  value={hours}
                  onChange={(event) => setHours(event.target.value)}
                  placeholder="e.g. 5"
                  className="w-full rounded-[10px] px-3 py-2 text-xs outline-none"
                  style={{
                    backgroundColor: "var(--color-paper)",
                    border: "1px solid var(--color-mist)",
                    color: "var(--color-ink)",
                  }}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium" style={{ color: "var(--color-graphite)" }}>
                  Target date (optional)
                </span>
                <input
                  type="date"
                  value={targetDate}
                  onChange={(event) => setTargetDate(event.target.value)}
                  className="w-full rounded-[10px] px-3 py-2 text-xs outline-none"
                  style={{
                    backgroundColor: "var(--color-paper)",
                    border: "1px solid var(--color-mist)",
                    color: "var(--color-ink)",
                  }}
                />
              </label>
            </div>
            <p className="mt-1.5 text-[11px]" style={{ color: "var(--color-steel)" }}>
              {hoursHint}
            </p>
          </section>

          {/* Q4 */}
          <section>
            <QuestionLabel index={4}>Anything you want to focus on or already know?</QuestionLabel>
            <textarea
              value={focusNote}
              onChange={(event) => setFocusNote(event.target.value.slice(0, FOCUS_MAX))}
              rows={2}
              maxLength={FOCUS_MAX}
              placeholder="e.g. Already comfortable with pandas basics"
              className="w-full resize-none rounded-[10px] px-3 py-2 text-xs outline-none"
              style={{
                backgroundColor: "var(--color-paper)",
                border: "1px solid var(--color-mist)",
                color: "var(--color-ink)",
              }}
            />
            <p className="mt-1 text-right text-[10px] tabular-nums" style={{ color: "var(--color-steel)" }}>
              {focusNote.length}/{FOCUS_MAX}
            </p>
          </section>

          {/* Toggle */}
          <section
            className="flex items-center justify-between gap-3 rounded-[12px] px-3 py-2.5"
            style={{ backgroundColor: "var(--color-canvas)", border: "1px solid var(--color-mist)" }}
          >
            <div>
              <p className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                Free resources only
              </p>
              <p className="text-[11px]" style={{ color: "var(--color-graphite)" }}>
                Hide paid courses and tiered links.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={freeOnly}
              onClick={() => setFreeOnly((value) => !value)}
              className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer"
              style={{ backgroundColor: freeOnly ? "var(--color-ember)" : "var(--color-mist)" }}
            >
              <span
                className="inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform"
                style={{
                  width: 18,
                  height: 18,
                  transform: freeOnly ? "translateX(23px)" : "translateX(3px)",
                }}
              />
            </button>
          </section>

          {error && (
            <p
              className="rounded-[10px] px-3 py-2 text-xs"
              style={{
                backgroundColor: "var(--color-danger-50)",
                border: "1px solid var(--color-danger-100)",
                color: "var(--color-danger)",
              }}
            >
              {error}
            </p>
          )}
        </div>

        <div
          className="sticky bottom-0 px-5 sm:px-7 py-4 flex flex-col-reverse sm:flex-row sm:items-center gap-3"
          style={{ backgroundColor: "var(--color-paper)", borderTop: "1px solid var(--color-mist)" }}
        >
          <button
            type="button"
            onClick={onSkip}
            disabled={busy}
            className="rounded-[10px] px-4 py-2.5 text-xs font-semibold cursor-pointer transition-colors disabled:opacity-60"
            style={{
              backgroundColor: "var(--color-paper)",
              border: "1px solid var(--color-mist)",
              color: "var(--color-graphite)",
            }}
          >
            Skip for now
          </button>
          <button
            type="button"
            onClick={handleGenerate}
            disabled={busy}
            className="flex-1 rounded-[10px] px-4 py-2.5 text-xs font-semibold cursor-pointer transition-colors disabled:opacity-60"
            style={{ backgroundColor: "var(--color-ember)", color: "var(--color-on-action)" }}
          >
            {busy ? "Generating roadmap…" : "Generate roadmap"}
          </button>
        </div>

        <p className="px-5 sm:px-7 pb-4 text-[10px] leading-relaxed" style={{ color: "var(--color-steel)" }}>
          We remember your learning style and free-resources choice for next time. You can change
          these answers later next to Regenerate.
        </p>
      </div>
    </div>
  );
}
