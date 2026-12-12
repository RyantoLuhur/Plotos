import { useState } from "react";
import { StatusBadge } from "./StatusBadge";
import type { Coaching } from "../types/assessment";

interface CareerCoachCardProps {
  coaching: Coaching | null;
  jobId?: string;
  onOpenRoadmap?: (jobId: string, skill: string) => void;
  compact?: boolean;
}

/**
 * Surfaces the coaching summary the assessment pipeline already computed.
 * No extra request: the backend stores it in the run result.
 */
export function CareerCoachCard({
  coaching,
  jobId,
  onOpenRoadmap,
  compact = false,
}: CareerCoachCardProps) {
  const [expanded, setExpanded] = useState(false);
  if (!coaching?.headline && !coaching?.advice?.length) return null;
  if (!coaching) return null;

  const advice = coaching.advice ?? [];
  const visible = expanded || compact ? advice : advice.slice(0, 3);
  const focusSkills = (coaching.focusSkills ?? []).slice(0, 6);

  return (
    <section
      aria-label="Career coach summary"
      className="rounded-[12px] border p-4 space-y-3"
      style={{ backgroundColor: "var(--color-warm-fog)", borderColor: "var(--color-mist)" }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p
            className="text-[11px] font-semibold uppercase tracking-[0.06em]"
            style={{ color: "var(--color-ember)" }}
          >
            Career Coach
          </p>
          {coaching.headline && (
            <p
              className="text-sm font-semibold mt-1 leading-snug"
              style={{ color: "var(--color-ink)" }}
            >
              {coaching.headline}
            </p>
          )}
        </div>
        <StatusBadge tone={coaching.llm ? "positive" : "neutral"}>
          {coaching.llm ? "AI plan" : "Rules-based plan"}
        </StatusBadge>
      </div>

      {visible.length > 0 && (
        <ol className="space-y-2.5">
          {visible.map((item, index) => (
            <li
              key={`${item.focus}-${index}`}
              className="rounded-[10px] border p-3 space-y-1"
              style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
            >
              <div className="flex items-baseline gap-2">
                <span
                  className="text-[11px] font-semibold tabular-nums"
                  style={{ color: "var(--color-pewter)" }}
                >
                  {String(index + 1).padStart(2, "0")}
                </span>
                <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                  {item.focus}
                </p>
              </div>
              {item.action && (
                <p className="text-xs leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                  {item.action}
                </p>
              )}
              {item.why && (
                <p className="text-[11px] leading-relaxed" style={{ color: "var(--color-pewter)" }}>
                  Why: {item.why}
                </p>
              )}
              {item.evidence && (
                <p className="text-[11px] leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                  Evidence: {item.evidence}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}

      {advice.length > 3 && !compact && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="text-xs font-medium underline underline-offset-2 cursor-pointer"
          style={{ color: "var(--color-graphite)" }}
        >
          {expanded ? "Show less" : `Show all ${advice.length} steps`}
        </button>
      )}

      {focusSkills.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold" style={{ color: "var(--color-graphite)" }}>
            Focus skills
          </p>
          <div className="flex flex-wrap gap-1.5">
            {focusSkills.map((skill) =>
              jobId && onOpenRoadmap ? (
                <button
                  key={skill}
                  type="button"
                  className="cursor-pointer transition-opacity hover:opacity-80"
                  onClick={() => onOpenRoadmap(jobId, skill)}
                  title={`Open roadmap for ${skill}`}
                >
                  <StatusBadge tone="neutral">{skill}</StatusBadge>
                </button>
              ) : (
                <StatusBadge key={skill} tone="neutral">
                  {skill}
                </StatusBadge>
              ),
            )}
          </div>
        </div>
      )}

      {coaching.nextProject && (
        <p className="text-xs leading-relaxed" style={{ color: "var(--color-graphite)" }}>
          <span className="font-semibold" style={{ color: "var(--color-ink)" }}>
            Next project:{" "}
          </span>
          {coaching.nextProject}
        </p>
      )}

      {!coaching.llm && (
        <p className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
          Built from your assessed gaps and roadmap. Enable the LLM coaching pass for richer phrasing.
        </p>
      )}
    </section>
  );
}
