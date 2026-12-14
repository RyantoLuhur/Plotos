import { useEffect, useState } from "react";
import { api } from "../api/client";
import { StatusBadge } from "./StatusBadge";
import { safeHttpUrl } from "../utils/url";
import type {
  JobPostingItem,
  RequirementEvidence,
} from "../types/assessment";

interface JobDetailDrawerProps {
  job: JobPostingItem | null;
  open: boolean;
  onClose: () => void;
  isSaved?: boolean;
  bookmarkBusy?: boolean;
  liveMode?: boolean;
  onToggleSave?: (jobId: string) => void;
  onAnalyzeGaps?: (job: JobPostingItem) => void;
  onOpenRoadmap?: (jobId: string, skill: string) => void;
}

const EVIDENCE_TONE = {
  matched: "positive",
  unconfirmed: "warning",
  missing: "danger",
} as const;

const HIGHLIGHT_ORDER: Record<string, number> = {
  qualifications: 0,
  responsibilities: 1,
  benefits: 2,
};

function hostnameOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "original posting";
  }
}

function DrawerLogo({
  company,
  logoUrl,
  accentBg = "#EEF2FF",
  accentText = "#3730A3",
}: {
  company: string;
  logoUrl?: string;
  accentBg?: string;
  accentText?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
  }, [logoUrl, company]);

  const initials = company
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

  if (logoUrl && !imgFailed) {
    return (
      <img
        src={logoUrl}
        alt={`${company} logo`}
        onError={() => setImgFailed(true)}
        className="w-11 h-11 rounded-[10px] object-contain border shrink-0 bg-white p-1"
        style={{ borderColor: "var(--color-mist)" }}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className="w-11 h-11 rounded-[10px] border flex items-center justify-center text-sm font-semibold shrink-0 tracking-tight"
      style={{
        backgroundColor: accentBg,
        color: accentText,
        borderColor: "var(--color-mist)",
      }}
    >
      {initials || "CO"}
    </div>
  );
}

export function JobDetailDrawer({
  job,
  open,
  onClose,
  isSaved = false,
  bookmarkBusy = false,
  liveMode = false,
  onToggleSave,
  onAnalyzeGaps,
  onOpenRoadmap,
}: JobDetailDrawerProps) {
  const [descExpanded, setDescExpanded] = useState(false);
  const [confirmSkill, setConfirmSkill] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<RequirementEvidence[]>([]);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [detailDescription, setDetailDescription] = useState<string | null>(null);

  useEffect(() => {
    setDescExpanded(false);
    setConfirmSkill(null);
    setDetailDescription(null);
  }, [job?.id, open]);

  // The list response is lean; the detail response carries the full description
  // and requirement-level evidence, so fetch it only when the drawer opens in
  // live mode.
  useEffect(() => {
    if (!open || !job?.id || !liveMode) {
      setEvidence(job?.requirementEvidence ?? []);
      setEvidenceLoading(false);
      return;
    }
    let cancelled = false;
    setEvidenceLoading(true);
    void api<JobPostingItem>(`/jobs/${encodeURIComponent(job.id)}`)
      .then((detail) => {
        if (!cancelled) {
          setEvidence(detail.requirementEvidence ?? []);
          setDetailDescription(detail.description ?? null);
        }
      })
      .catch(() => {
        if (!cancelled) setEvidence([]);
      })
      .finally(() => {
        if (!cancelled) setEvidenceLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, job?.id, job?.requirementEvidence, liveMode]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open || !job) return null;

  const domain = hostnameOf(job.originalUrl);
  const scoreColor =
    job.matchScore >= 70
      ? "var(--color-positive)"
      : job.matchScore >= 40
        ? "var(--color-ink)"
        : "var(--color-graphite)";

  const sortedHighlights = [...(job.jobHighlights ?? [])].sort((a, b) => {
    const rankA = HIGHLIGHT_ORDER[a.title.trim().toLowerCase()] ?? 99;
    const rankB = HIGHLIGHT_ORDER[b.title.trim().toLowerCase()] ?? 99;
    return rankA - rankB;
  });

  const descriptionText = (detailDescription ?? job.description ?? "").trim();
  const canToggleDesc = descriptionText.length > 220 || descriptionText.includes("\n");

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="job-drawer-title"
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close job details"
        onClick={onClose}
        className="fixed inset-0 bg-black/35 cursor-default animate-backdrop-in"
      />

      {/* Slide-over panel (full-screen mobile, right 560px drawer on desktop) */}
      <div
        className="relative z-10 w-full sm:max-w-[560px] h-full flex flex-col border-l shadow-2xl animate-drawer-in"
        style={{
          backgroundColor: "var(--color-paper)",
          borderColor: "var(--color-mist)",
        }}
      >
        {/* 1. Sticky Header */}
        <header
          className="shrink-0 px-5 py-4 border-b flex items-start justify-between gap-3"
          style={{ borderColor: "var(--color-mist)", backgroundColor: "var(--color-paper)" }}
        >
          <div className="flex items-start gap-3.5 min-w-0">
            <DrawerLogo
              company={job.company}
              logoUrl={job.companyLogoUrl}
              accentBg={job.companyProfile?.accentBg}
              accentText={job.companyProfile?.accentText}
            />
            <div className="min-w-0 space-y-1">
              <h2
                id="job-drawer-title"
                className="text-base sm:text-lg font-semibold leading-snug"
                style={{ color: "var(--color-ink)", letterSpacing: "-0.015em" }}
              >
                {job.title}
              </h2>
              <p className="text-xs font-medium" style={{ color: "var(--color-ink)" }}>
                {job.company}{" "}
                <span className="font-normal" style={{ color: "var(--color-graphite)" }}>
                  · {job.location || "Location not listed"}
                </span>
              </p>
              <p className="text-[11px] flex flex-wrap items-center gap-1.5" style={{ color: "var(--color-pewter)" }}>
                <span>via {job.source}</span>
                {typeof job.companyRating === "number" && (
                  <span style={{ color: "var(--color-ink)" }}>· ★ {job.companyRating.toFixed(1)}</span>
                )}
                {job.isOlder && (
                  <StatusBadge tone="neutral">Older (&gt;30d)</StatusBadge>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onToggleSave && (
              <button
                type="button"
                disabled={bookmarkBusy}
                onClick={() => onToggleSave(job.id)}
                aria-pressed={isSaved}
                aria-label={isSaved ? `Remove ${job.title} from saved jobs` : `Save ${job.title}`}
                title={isSaved ? "Saved" : "Save job"}
                className="inline-flex items-center justify-center w-8 h-8 rounded-[10px] border cursor-pointer transition-colors"
                style={{
                  backgroundColor: isSaved ? "var(--color-ember-50)" : "var(--color-paper)",
                  borderColor: isSaved ? "var(--color-ember-200)" : "var(--color-mist)",
                  color: isSaved ? "var(--color-ember)" : "var(--color-graphite)",
                }}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill={isSaved ? "currentColor" : "none"} aria-hidden="true">
                  <path
                    d="M4 2.5h8a1 1 0 0 1 1 1v10l-5-3-5 3v-10a1 1 0 0 1 1-1Z"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close panel"
              title="Close (Esc)"
              className="inline-flex items-center justify-center w-8 h-8 rounded-[10px] border cursor-pointer transition-colors"
              style={{
                backgroundColor: "var(--color-paper)",
                borderColor: "var(--color-mist)",
                color: "var(--color-graphite)",
              }}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M4 4l8 8M12 4 4 12"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
        </header>

        {/* 2. Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {/* Job Metadata: Type, Salary, Posted Date */}
          <section
            aria-label="Job summary"
            className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
          >
            <div
              className="rounded-[10px] border px-3 py-2 space-y-0.5"
              style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
            >
              <p className="text-[10px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-pewter)" }}>
                Job type
              </p>
              <p
                className="text-xs font-medium truncate"
                style={{
                  color: job.employmentType || job.workMode ? "var(--color-ink)" : "var(--color-pewter)",
                }}
              >
                {[job.employmentType, job.workMode].filter(Boolean).join(" · ") || "Not specified"}
              </p>
            </div>

            <div
              className="rounded-[10px] border px-3 py-2 space-y-0.5"
              style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
            >
              <p className="text-[10px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-pewter)" }}>
                Salary
              </p>
              <p
                className="text-xs font-semibold tabular-nums truncate"
                style={{ color: job.salaryRange ? "var(--color-positive)" : "var(--color-pewter)" }}
              >
                {job.salaryRange || "Not disclosed"}
              </p>
            </div>

            <div
              className="rounded-[10px] border px-3 py-2 space-y-0.5"
              style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
            >
              <p className="text-[10px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-pewter)" }}>
                Posted
              </p>
              <p
                className="text-xs font-medium tabular-nums truncate"
                style={{
                  color: job.postedAgo || job.postingDate || job.dateFound ? "var(--color-ink)" : "var(--color-pewter)",
                }}
              >
                {job.postedAgo || job.postingDate || job.dateFound || "Recently"}
              </p>
            </div>
          </section>

          {/* Score + Skill Match Breakdown */}
          <section
            className="rounded-[12px] p-4 border space-y-3.5"
            style={{ backgroundColor: "var(--color-warm-fog)", borderColor: "var(--color-mist)" }}
          >
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ember)" }}>
                  Profile Match
                </p>
                <p className="text-xs mt-0.5" style={{ color: "var(--color-graphite)" }}>
                  Profile-to-requirement match, not hiring probability.
                </p>
              </div>
              <div className="text-2xl font-semibold tabular-nums shrink-0" style={{ color: scoreColor }}>
                {job.matchScore}%
              </div>
            </div>

            {job.platformTags && job.platformTags.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: "var(--color-mist)" }}>
                <p className="text-[11px] font-semibold" style={{ color: "var(--color-graphite)" }}>
                  Platform listed skills
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {job.platformTags.map((tag) => (
                    <StatusBadge key={`pt-${tag}`} tone="neutral">
                      {tag}
                    </StatusBadge>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: "var(--color-mist)" }}>
              {job.matchedSkills.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold" style={{ color: "var(--color-positive)" }}>
                    Matched skills ({job.matchedSkills.length})
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {job.matchedSkills.map((s) => (
                      <StatusBadge key={`dm-${s}`} tone="positive">
                        {s}
                      </StatusBadge>
                    ))}
                  </div>
                </div>
              )}

              {job.unconfirmedSkills.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold" style={{ color: "var(--color-warning)" }}>
                    Needs proof ({job.unconfirmedSkills.length})
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {job.unconfirmedSkills.map((s) =>
                      onOpenRoadmap ? (
                        <button
                          key={`du-${s}`}
                          type="button"
                          onClick={() => setConfirmSkill(s)}
                          className="cursor-pointer transition-opacity hover:opacity-80"
                          title={`Open roadmap for ${s}`}
                        >
                          <StatusBadge tone="warning">{s}</StatusBadge>
                        </button>
                      ) : (
                        <StatusBadge key={`du-${s}`} tone="warning">
                          {s}
                        </StatusBadge>
                      ),
                    )}
                  </div>
                </div>
              )}

              {job.missingSkills.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold" style={{ color: "var(--color-danger)" }}>
                    Missing skills ({job.missingSkills.length})
                    {onOpenRoadmap && (
                      <span className="ml-1.5 font-normal" style={{ color: "var(--color-pewter)" }}>
                        · click a skill to start its roadmap
                      </span>
                    )}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {job.missingSkills.map((s) =>
                      onOpenRoadmap ? (
                        <button
                          key={`dx-${s}`}
                          type="button"
                          onClick={() => setConfirmSkill(s)}
                          className="cursor-pointer transition-opacity hover:opacity-80"
                          title={`Open roadmap for ${s}`}
                        >
                          <StatusBadge tone="danger">{s}</StatusBadge>
                        </button>
                      ) : (
                        <StatusBadge key={`dx-${s}`} tone="danger">
                          {s}
                        </StatusBadge>
                      ),
                    )}
                  </div>
                </div>
              )}

              <div
                className="space-y-2 pt-2 border-t"
                style={{ borderColor: "var(--color-mist)" }}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold" style={{ color: "var(--color-graphite)" }}>
                    Why this match
                  </p>
                  {evidenceLoading && (
                    <span className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
                      Loading evidence…
                    </span>
                  )}
                </div>
                {!evidenceLoading && evidence.length === 0 && (
                  <p className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
                    No requirement-level evidence is stored for this posting.
                  </p>
                )}
                {evidence.length > 0 && (
                  <ul className="space-y-1.5">
                    {evidence.map((row) => (
                      <li
                        key={`ev-${row.skill}`}
                        className="rounded-[8px] border px-2.5 py-2 space-y-0.5"
                        style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium" style={{ color: "var(--color-ink)" }}>
                            {row.skill}
                          </span>
                          <StatusBadge tone={EVIDENCE_TONE[row.status]}>
                            <span className="capitalize">{row.status}</span>
                          </StatusBadge>
                        </div>
                        <p className="text-[11px] leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                          {row.evidenceNote?.trim() ||
                            (row.status === "missing"
                              ? "No matching CV evidence found."
                              : "No stored evidence note.")}
                        </p>
                        {(row.userLevel || row.confidence) && (
                          <p className="text-[10px]" style={{ color: "var(--color-pewter)" }}>
                            {[row.userLevel, row.confidence ? `${row.confidence} confidence` : ""]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {confirmSkill && onOpenRoadmap && (
                <div
                  className="rounded-[10px] border p-3 flex flex-wrap items-center justify-between gap-2.5"
                  style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-ember-200)" }}
                >
                  <p className="text-xs" style={{ color: "var(--color-ink)" }}>
                    Start learning roadmap for <strong>{confirmSkill}</strong>?
                  </p>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmSkill(null)}
                      className="rounded-[8px] border px-2.5 py-1 text-xs font-medium cursor-pointer"
                      style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-graphite)" }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const target = confirmSkill;
                        setConfirmSkill(null);
                        onClose();
                        onOpenRoadmap(job.id, target);
                      }}
                      className="btn-glass-primary rounded-[8px] px-3 py-1 text-xs font-semibold cursor-pointer"
                    >
                      Open roadmap →
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Highlights: Qualifications, Responsibilities, Benefits */}
          {sortedHighlights.length > 0 ? (
            <section aria-label="Role details" className="space-y-3">
              {sortedHighlights.map((block) => {
                const lower = block.title.toLowerCase();
                const dotColor = lower.includes("benefit")
                  ? "var(--color-positive)"
                  : lower.includes("responsib")
                  ? "var(--color-graphite)"
                  : "var(--color-ember)";

                return (
                  <div
                    key={block.title}
                    className="rounded-[10px] border p-3.5 space-y-2"
                    style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                  >
                    <h3
                      className="text-[11px] font-semibold uppercase tracking-[0.06em]"
                      style={{ color: "var(--color-ink)" }}
                    >
                      {block.title}
                    </h3>
                    <ul className="space-y-1.5 text-xs leading-relaxed max-w-[68ch]" style={{ color: "var(--color-graphite)" }}>
                      {block.items.map((item, index) => (
                        <li key={`${block.title}-${index}`} className="flex items-start gap-2">
                          <span className="mt-1.5 h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: dotColor }} />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </section>
          ) : job.companyProfile?.highlights && job.companyProfile.highlights.length > 0 ? (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ink)" }}>
                Highlights
              </h3>
              <ul className="space-y-1.5 text-xs leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                {job.companyProfile.highlights.map((h) => (
                  <li key={h} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: "var(--color-positive)" }} />
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* Collapsible Full Description */}
          {descriptionText && (
            <section className="space-y-2 pt-2 border-t" style={{ borderColor: "var(--color-fog)" }}>
              <h3
                className="text-xs font-semibold uppercase tracking-[0.06em]"
                style={{ color: "var(--color-ink)" }}
              >
                Full Description
              </h3>
              <p
                className={`text-xs leading-relaxed whitespace-pre-line max-w-[68ch] ${
                  descExpanded ? "" : "line-clamp-4"
                }`}
                style={{ color: "var(--color-graphite)" }}
              >
                {descriptionText}
              </p>
              {canToggleDesc && (
                <button
                  type="button"
                  onClick={() => setDescExpanded((prev) => !prev)}
                  className="text-xs font-semibold underline underline-offset-2 cursor-pointer"
                  style={{ color: "var(--color-ember)" }}
                >
                  {descExpanded ? "Show less" : "Show full description"}
                </button>
              )}
            </section>
          )}

          {/* Apply Options */}
          {((job.applyOptions && job.applyOptions.length > 0) || job.originalUrl) && (
            <section className="space-y-2.5 pt-3 border-t" style={{ borderColor: "var(--color-fog)" }}>
              <h3
                className="text-[11px] font-semibold uppercase tracking-[0.06em]"
                style={{ color: "var(--color-ink)" }}
              >
                Apply
              </h3>
              <div className="flex flex-wrap gap-2">
                {job.applyOptions && job.applyOptions.length > 0 ? (
                  job.applyOptions.map((opt) => (
                    <a
                      key={`${opt.title}-${opt.link}`}
                      href={safeHttpUrl(opt.link)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-[10px] border px-3 py-2 text-xs font-medium transition-colors hover:underline underline-offset-2"
                      style={{
                        backgroundColor: "var(--color-paper)",
                        borderColor: "var(--color-mist)",
                        color: "var(--color-ink)",
                      }}
                    >
                      <span>Apply on {opt.title}</span>
                      <span aria-hidden="true">↗</span>
                    </a>
                  ))
                ) : job.originalUrl ? (
                  <a
                    href={safeHttpUrl(job.originalUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-[10px] border px-3 py-2 text-xs font-medium transition-colors hover:underline underline-offset-2"
                    style={{
                      backgroundColor: "var(--color-paper)",
                      borderColor: "var(--color-mist)",
                      color: "var(--color-ink)",
                    }}
                  >
                    <span>Apply on {domain}</span>
                    <span aria-hidden="true">↗</span>
                  </a>
                ) : null}
              </div>
            </section>
          )}
        </div>

        {/* 3. Sticky Footer */}
        <footer
          className="shrink-0 px-5 py-3.5 border-t flex flex-wrap items-center justify-between gap-3"
          style={{ borderColor: "var(--color-mist)", backgroundColor: "var(--color-paper)" }}
        >
          {job.originalUrl ? (
            <a
              href={safeHttpUrl(job.originalUrl)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium transition-colors hover:underline underline-offset-2"
              style={{ color: "var(--color-graphite)" }}
            >
              <span>View original on {domain}</span>
              <span aria-hidden="true">↗</span>
            </a>
          ) : (
            <span className="text-xs" style={{ color: "var(--color-pewter)" }}>
              Sample posting ({job.dateFound})
            </span>
          )}

          {onAnalyzeGaps ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onAnalyzeGaps(job);
              }}
              className="btn-glass-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold rounded-[10px] cursor-pointer"
            >
              <span>Analyze skill gaps</span>
              <span aria-hidden="true">→</span>
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  );
}
