import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../api/client";
import { PlotosMark } from "./PlotosMark";
import { useRefreshGuard } from "../utils/useRefreshGuard";
import { safeHttpUrl } from "../utils/url";

interface CapstoneActivityItem {
  label: string;
  ok: boolean;
}

interface CapstoneChecklistItem {
  topic: string;
  status: "seen_in_evidence" | "claimed_only" | "cannot_assess";
  sourceLabel: string;
  quote: string;
  reason: string;
}

export interface CapstoneReviewResponse {
  roadmapId: string;
  skill: string;
  disclaimer: string;
  activity: CapstoneActivityItem[];
  checklist: CapstoneChecklistItem[];
  tips: string[];
  levelSuggestion: {
    eligible: boolean;
    skill: string;
    currentLevel: string;
    suggestedLevel: string;
    ruleSummary: string;
  };
  evidenceUrl: string | null;
  answers?: {
    whatBuilt: string;
    yourPart: string;
    whereSkillUsed: string;
    fileName?: string | null;
  };
  reviewedAt?: string;
}

interface CapstoneConfirmResponse {
  confirmed: boolean;
  skill: string;
  newLevel: string;
  evidenceType: string;
  recalculatedJobs: number;
}

interface CapstoneReviewModalProps {
  open: boolean;
  roadmapId: string;
  skillName: string;
  backLabel?: string;
  initialReview?: CapstoneReviewResponse | null;
  onClose: () => void;
  onConfirmed?: (result: CapstoneConfirmResponse) => void;
}

const MAX_PDF_BYTES = 5 * 1024 * 1024;

export function CapstoneReviewModal({
  open,
  roadmapId,
  skillName,
  backLabel = "Back",
  initialReview = null,
  onClose,
  onConfirmed,
}: CapstoneReviewModalProps) {
  const [whatBuilt, setWhatBuilt] = useState("");
  const [yourPart, setYourPart] = useState("");
  const [whereSkillUsed, setWhereSkillUsed] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<CapstoneReviewResponse | null>(null);
  const [confirmedResult, setConfirmedResult] = useState<CapstoneConfirmResponse | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useRefreshGuard(busy || confirmBusy);

  // OPT-026: Escape closes the dialog and Tab focus is trapped inside it.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const root = dialogRef.current;
      if (!root) return;
      const focusable = root.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      setResult(null);
      setConfirmedResult(null);
      setError("");
      return;
    }
    if (initialReview) {
      setResult(initialReview);
      setWhatBuilt(initialReview.answers?.whatBuilt ?? "");
      setYourPart(initialReview.answers?.yourPart ?? "");
      setWhereSkillUsed(initialReview.answers?.whereSkillUsed ?? "");
      setRepoUrl(initialReview.evidenceUrl ?? "");
      setConfirmedResult(null);
      setError("");
    } else {
      setResult(null);
      setConfirmedResult(null);
      setError("");
    }
  }, [open, initialReview, roadmapId]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!whatBuilt.trim() || !yourPart.trim() || !whereSkillUsed.trim()) {
      setError("Please answer all three questions about your project.");
      return;
    }
    if (!repoUrl.trim() && !pdfFile) {
      setError("Add at least one piece of evidence: a public URL or a project file.");
      return;
    }
    if (pdfFile && pdfFile.size > MAX_PDF_BYTES) {
      setError("The uploaded file exceeds the 5 MB limit.");
      return;
    }

    setBusy(true);
    try {
      const form = new FormData();
      form.append("what_built", whatBuilt.trim());
      form.append("your_part", yourPart.trim());
      form.append("where_skill_used", whereSkillUsed.trim());
      if (repoUrl.trim()) form.append("repo_url", repoUrl.trim());
      if (pdfFile) form.append("pdf", pdfFile);

      const res = await api<CapstoneReviewResponse>(`/roadmaps/${encodeURIComponent(roadmapId)}/capstone/review`, {
        method: "POST",
        body: form,
      });
      setResult(res);
      setConfirmedResult(null);
    } catch (err) {
      setError((err as Error).message || "Could not review your capstone evidence.");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async () => {
    if (!result) return;
    setConfirmBusy(true);
    setError("");
    try {
      const res = await api<CapstoneConfirmResponse>(
        `/roadmaps/${encodeURIComponent(result.roadmapId || roadmapId)}/capstone/confirm`,
        {
          method: "POST",
          body: JSON.stringify({
            suggestedLevel: result.levelSuggestion.suggestedLevel,
            evidenceUrl: result.evidenceUrl,
          }),
        },
      );
      setConfirmedResult(res);
      onConfirmed?.(res);
    } catch (err) {
      setError((err as Error).message || "Could not confirm level update.");
    } finally {
      setConfirmBusy(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 overflow-y-auto"
      style={{ backgroundColor: "var(--color-warm-fog)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="capstone-screen-title"
    >
      {/* Top Bar */}
      <header
        className="sticky top-0 z-10 border-b"
        style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
      >
        <div className="max-w-[820px] mx-auto px-5 sm:px-8 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
            <PlotosMark />
            <span className="workspace-wordmark">plotos</span>
          </div>
          <div className="flex items-center gap-4">
            {result && (
              <button
                type="button"
                onClick={() => setResult(null)}
                className="text-xs font-medium underline underline-offset-2 cursor-pointer"
                style={{ color: "var(--color-ember)" }}
              >
                Edit submission
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="text-xs font-medium underline underline-offset-2 cursor-pointer"
              style={{ color: "var(--color-graphite)" }}
            >
              {backLabel}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[820px] mx-auto px-5 sm:px-8 py-8 sm:py-10 space-y-6">
        {!result ? (
          /* SCREEN 1: SUBMIT EVIDENCE */
          <>
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ember)" }}>
                {skillName.toUpperCase()} ROADMAP · PROVE
              </p>
              <h1
                id="capstone-screen-title"
                className="text-3xl sm:text-4xl font-semibold tracking-tight"
                style={{ color: "var(--color-ink)" }}
              >
                Capstone review
              </h1>
              <p className="text-sm" style={{ color: "var(--color-graphite)" }}>
                Show what you built. The agent checks your evidence against the target skill. No README needed.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-[12px] border px-4 py-3 text-xs font-medium"
                style={{
                  backgroundColor: "var(--color-danger-50)",
                  borderColor: "var(--color-danger-100)",
                  color: "var(--color-danger)",
                }}
              >
                {error}
              </div>
            )}

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
              <section
                className="rounded-[12px] border p-5 sm:p-6 space-y-4"
                style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
              >
                <h2 className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                  1. Tell us about your project
                </h2>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--color-ink)" }}>
                    What did you build?
                  </label>
                  <textarea
                    required
                    rows={2}
                    value={whatBuilt}
                    onChange={(e) => setWhatBuilt(e.target.value)}
                    placeholder={`e.g. A working project or deliverable applying ${skillName}`}
                    className="w-full rounded-[10px] border px-3 py-2 text-xs sm:text-sm"
                    style={{
                      backgroundColor: "var(--color-paper)",
                      borderColor: "var(--color-mist)",
                      color: "var(--color-ink)",
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--color-ink)" }}>
                    Which part did you do yourself?
                  </label>
                  <textarea
                    required
                    rows={2}
                    value={yourPart}
                    onChange={(e) => setYourPart(e.target.value)}
                    placeholder="e.g. Describe the exact component, analysis, or implementation you owned"
                    className="w-full rounded-[10px] border px-3 py-2 text-xs sm:text-sm"
                    style={{
                      backgroundColor: "var(--color-paper)",
                      borderColor: "var(--color-mist)",
                      color: "var(--color-ink)",
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--color-ink)" }}>
                    Where is {skillName} used?
                  </label>
                  <textarea
                    required
                    rows={2}
                    value={whereSkillUsed}
                    onChange={(e) => setWhereSkillUsed(e.target.value)}
                    placeholder={`e.g. Point to the section, file, or workflow where ${skillName} is applied`}
                    className="w-full rounded-[10px] border px-3 py-2 text-xs sm:text-sm"
                    style={{
                      backgroundColor: "var(--color-paper)",
                      borderColor: "var(--color-mist)",
                      color: "var(--color-ink)",
                    }}
                  />
                </div>
              </section>

              <section
                className="rounded-[12px] border p-5 sm:p-6 space-y-4"
                style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
              >
                <h2 className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                  2. Add evidence (at least one)
                </h2>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--color-ink)" }}>
                    Public page, portfolio or repository link
                  </label>
                  <input
                    type="url"
                    value={repoUrl}
                    onChange={(e) => setRepoUrl(e.target.value)}
                    placeholder="https://"
                    className="w-full rounded-[10px] border px-3 py-2 text-xs sm:text-sm"
                    style={{
                      backgroundColor: "var(--color-paper)",
                      borderColor: "var(--color-mist)",
                      color: "var(--color-ink)",
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--color-ink)" }}>
                    Project file or report (PDF, code, Markdown, TXT, max 5 MB)
                  </label>
                  <div
                    className="rounded-[10px] border border-dashed px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                    style={{ borderColor: "var(--color-mist)" }}
                  >
                    <input
                      type="file"
                      accept=".pdf,.md,.txt,.py,.ts,.tsx,.js,.jsx,.sql,.json,.csv,.ipynb,.yaml,.yml,.html,.css,.tex,text/*,application/pdf"
                      onChange={(e) => {
                        const file = e.target.files?.[0] ?? null;
                        if (file && file.size > MAX_PDF_BYTES) {
                          setError("The uploaded file exceeds the 5 MB limit.");
                          setPdfFile(null);
                          return;
                        }
                        setError("");
                        setPdfFile(file);
                      }}
                      className="text-xs file:mr-3 file:rounded-[6px] file:border file:px-2.5 file:py-1 file:text-xs file:font-medium cursor-pointer"
                      style={{ color: "var(--color-graphite)" }}
                    />
                    {pdfFile && (
                      <button
                        type="button"
                        onClick={() => setPdfFile(null)}
                        className="text-xs underline cursor-pointer"
                        style={{ color: "var(--color-pewter)" }}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                <div
                  className="rounded-[10px] border px-3.5 py-2.5 text-xs"
                  style={{
                    backgroundColor: "var(--color-warning-50)",
                    borderColor: "var(--color-warning-100)",
                    color: "var(--color-warning)",
                  }}
                >
                  Do not upload confidential or personal data, such as internal company reports.
                </div>
              </section>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="btn-glass-primary px-6 py-2.5 text-xs sm:text-sm font-semibold rounded-[12px] cursor-pointer disabled:opacity-50"
                >
                  {busy ? "Reviewing evidence…" : "Review my evidence"}
                </button>
              </div>
            </form>
          </>
        ) : (
          /* SCREEN 2: RESULT */
          <>
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ember)" }}>
                RESULT · {result.skill.toUpperCase()}
              </p>
              <h1
                id="capstone-screen-title"
                className="text-3xl sm:text-4xl font-semibold tracking-tight"
                style={{ color: "var(--color-ink)" }}
              >
                Evidence review
              </h1>
              <p className="text-sm" style={{ color: "var(--color-graphite)" }}>
                {result.disclaimer}
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-[12px] border px-4 py-3 text-xs font-medium"
                style={{
                  backgroundColor: "var(--color-danger-50)",
                  borderColor: "var(--color-danger-100)",
                  color: "var(--color-danger)",
                }}
              >
                {error}
              </div>
            )}

            {/* Agent Activity */}
            <div
              className="rounded-[12px] border px-4 py-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs"
              style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-graphite)" }}
            >
              {result.activity.map((act, idx) => (
                <span key={`${act.label}-${idx}`} className="inline-flex items-center gap-1.5">
                  <span style={{ color: act.ok ? "var(--color-positive)" : "var(--color-danger)" }}>
                    {act.ok ? "✓" : "✕"}
                  </span>
                  <span>{act.label}</span>
                </span>
              ))}
            </div>

            {/* Submitted Q&A + Evidence */}
            {result.answers && (
              <section
                className="rounded-[16px] border p-5 sm:p-6 space-y-4"
                style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-pewter)" }}>
                    Your submitted answers &amp; evidence
                  </h2>
                  {result.reviewedAt && (
                    <span className="text-[11px] tabular-nums" style={{ color: "var(--color-pewter)" }}>
                      Reviewed {new Date(result.reviewedAt).toLocaleString()}
                    </span>
                  )}
                </div>

                <div className="space-y-3 text-xs sm:text-sm">
                  <div className="space-y-1">
                    <p className="font-semibold" style={{ color: "var(--color-ink)" }}>
                      1. What did you build?
                    </p>
                    <p className="whitespace-pre-wrap leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                      {result.answers.whatBuilt}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <p className="font-semibold" style={{ color: "var(--color-ink)" }}>
                      2. Which part did you do yourself?
                    </p>
                    <p className="whitespace-pre-wrap leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                      {result.answers.yourPart}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <p className="font-semibold" style={{ color: "var(--color-ink)" }}>
                      3. Where is {result.skill} used?
                    </p>
                    <p className="whitespace-pre-wrap leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                      {result.answers.whereSkillUsed}
                    </p>
                  </div>

                  {(result.evidenceUrl || result.answers.fileName) && (
                    <div className="pt-2 border-t flex flex-wrap items-center gap-3 text-xs" style={{ borderColor: "var(--color-mist)" }}>
                      {result.evidenceUrl && (
                        <a
                          href={safeHttpUrl(result.evidenceUrl)}
                          target="_blank"
                          rel="noreferrer"
                          className="font-medium underline underline-offset-2 break-all"
                          style={{ color: "var(--color-ember)" }}
                        >
                          {result.evidenceUrl} ↗
                        </a>
                      )}
                      {result.answers.fileName && (
                        <span
                          className="px-2 py-0.5 rounded-[6px] border"
                          style={{ backgroundColor: "var(--color-surface)", borderColor: "var(--color-mist)", color: "var(--color-graphite)" }}
                        >
                          File: {result.answers.fileName}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Skill Checklist */}
            <section
              className="rounded-[12px] border p-5 sm:p-6 space-y-3"
              style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
            >
              <h2 className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                Skill checklist
              </h2>
              <div className="divide-y divide-[var(--color-fog)]">
                {result.checklist.map((item) => {
                  const badgeStyle =
                    item.status === "seen_in_evidence"
                      ? { bg: "var(--color-positive-50)", border: "var(--color-positive-100)", color: "var(--color-positive)", label: "✓ Seen in evidence" }
                      : item.status === "claimed_only"
                        ? { bg: "var(--color-warning-50)", border: "var(--color-warning-100)", color: "var(--color-warning)", label: "! Claimed only" }
                        : { bg: "var(--color-fog)", border: "var(--color-mist)", color: "var(--color-graphite)", label: "? Cannot assess" };

                  return (
                    <div key={item.topic} className="py-3 first:pt-1 last:pb-1 flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs sm:text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                          {item.topic}
                        </p>
                        {item.status === "seen_in_evidence" && item.quote ? (
                          <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                            {item.sourceLabel ? `${item.sourceLabel}: ` : ""}“{item.quote}”
                          </p>
                        ) : (
                          <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                            {item.reason || "Not found in the extracted evidence."}
                          </p>
                        )}
                      </div>
                      <span
                        className="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold"
                        style={{
                          backgroundColor: badgeStyle.bg,
                          borderColor: badgeStyle.border,
                          color: badgeStyle.color,
                        }}
                      >
                        {badgeStyle.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* 3 Ways to Improve */}
            <section
              className="rounded-[12px] border p-5 sm:p-6 space-y-2.5"
              style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
            >
              <h2 className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                3 ways to improve
              </h2>
              <ol className="space-y-1.5 text-xs sm:text-sm list-decimal pl-5" style={{ color: "var(--color-graphite)" }}>
                {result.tips.map((tip, idx) => (
                  <li key={idx}>{tip}</li>
                ))}
              </ol>
            </section>

            {/* Level Update Confirmation Bar */}
            {confirmedResult ? (
              <div
                className="rounded-[12px] border p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3"
                style={{
                  backgroundColor: "var(--color-positive-50)",
                  borderColor: "var(--color-positive-100)",
                  color: "var(--color-positive)",
                }}
              >
                <div className="text-xs space-y-0.5">
                  <p className="font-semibold">
                    Confirmed: {confirmedResult.skill} updated to {confirmedResult.newLevel} (evidence-linked)
                  </p>
                  <p>
                    Recalculated match scores across {confirmedResult.recalculatedJobs} job(s).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-[10px] border px-4 py-2 text-xs font-semibold cursor-pointer"
                  style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-positive-100)", color: "var(--color-ink)" }}
                >
                  Done
                </button>
              </div>
            ) : result.levelSuggestion.eligible ? (
              <div
                className="rounded-[12px] border p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
                style={{ backgroundColor: "var(--color-warm-fog)", borderColor: "var(--color-ember-200)" }}
              >
                <div className="space-y-0.5 text-xs">
                  <p className="font-semibold" style={{ color: "var(--color-ink)" }}>
                    Suggested: {result.levelSuggestion.skill} {result.levelSuggestion.currentLevel} →{" "}
                    {result.levelSuggestion.suggestedLevel} (evidence-linked)
                  </p>
                  <p style={{ color: "var(--color-graphite)" }}>
                    Nothing changes until you confirm. Match scores are then recalculated.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={confirmBusy}
                    onClick={() => setResult(null)}
                    className="rounded-[10px] border px-3.5 py-2 text-xs font-semibold cursor-pointer"
                    style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
                  >
                    Improve first
                  </button>
                  <button
                    type="button"
                    disabled={confirmBusy}
                    onClick={() => void handleConfirm()}
                    className="btn-glass-primary rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {confirmBusy ? "Confirming…" : "Confirm level update"}
                  </button>
                </div>
              </div>
            ) : (
              <div
                className="rounded-[12px] border p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
                style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
              >
                <div className="space-y-0.5 text-xs">
                  <p className="font-semibold" style={{ color: "var(--color-ink)" }}>
                    Level update not suggested yet
                  </p>
                  <p style={{ color: "var(--color-graphite)" }}>
                    {result.levelSuggestion.ruleSummary}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setResult(null)}
                  className="rounded-[10px] border px-4 py-2 text-xs font-semibold cursor-pointer"
                  style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
                >
                  Improve first
                </button>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
