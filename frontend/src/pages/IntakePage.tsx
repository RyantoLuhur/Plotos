import { useState, type FormEvent } from "react";
import { PdfDropzone, type SelectedPdfFile } from "../components/PdfDropzone";
import { TabLoadingSkeleton } from "../components/TabLoadingSkeleton";
import { WorkspaceStepper } from "../components/WorkspaceStepper";
import type { IntakePayload, StudyStatus, StudyYear } from "../types/assessment";

interface IntakePageProps {
  initialData?: IntakePayload | null;
  onContinue: (payload: IntakePayload) => void;
  onBackHome: () => void;
  busy?: boolean;
  error?: string;
}

export function IntakePage({ initialData = null, onContinue, onBackHome, busy = false, error = "" }: IntakePageProps) {
  const [cvFile, setCvFile] = useState<SelectedPdfFile | null>(
    initialData?.cvFile ?? null,
  );
  const [studyStatus, setStudyStatus] = useState<StudyStatus>(
    initialData?.studyStatus ?? "studying",
  );
  const [studyYear, setStudyYear] = useState<StudyYear>(initialData?.studyYear ?? "Year 3");
  const [curriculumFile, setCurriculumFile] = useState<SelectedPdfFile | null>(
    initialData?.curriculumFile ?? null,
  );

  const canContinue = Boolean(cvFile);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canContinue) return;
    onContinue({
      cvFile,
      studyStatus,
      studyYear,
      curriculumFile,
      targetRole: initialData?.targetRole ?? "",
      locationPreference: initialData?.locationPreference ?? "",
    });
  };

  return (
    <div className="workspace-screen min-h-screen flex flex-col" style={{ backgroundColor: "var(--color-fog)" }}>
      <WorkspaceStepper currentStep={1} onBackHome={onBackHome} />

      <main className="flex-1 py-10 sm:py-14">
        <div className="max-w-[1060px] mx-auto px-5 sm:px-8 space-y-6">
          {/* Header */}
          <div className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ember)" }}>
              Step 01 · Intake
            </p>
            <h1
              className="text-3xl sm:text-4xl font-semibold leading-[1.15]"
              style={{ color: "var(--color-ink)", letterSpacing: "-0.02em" }}
            >
              Intake &amp; Academic Context
            </h1>
            <p className="text-base leading-relaxed max-w-[58ch]" style={{ color: "var(--color-graphite)" }}>
              Upload your CV and optional university curriculum to match live job postings, analyze skill gaps, and build a roadmap.
            </p>
          </div>

          {busy ? (
            <TabLoadingSkeleton
              title="Analyzing your PDF files…"
              subtitle="Extracting skills, projects, and coursework in memory before Step 2 review."
              variant="form"
            />
          ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Upload Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
              <div
                className="rounded-[12px] p-6 sm:p-7 flex flex-col justify-between gap-4 border"
                style={{
                  backgroundColor: "var(--color-paper)",
                  borderColor: "var(--color-mist)",
                }}
              >
                <PdfDropzone
                  label="Upload CV"
                  kind="cv"
                  required
                  helperText="We extract your skills, projects, and education for your review."
                  value={cvFile}
                  onChange={setCvFile}
                />
                <p className="text-xs leading-relaxed" style={{ color: "var(--color-pewter)" }}>
                  Use synthetic CVs or consenting team-member CVs only. Processed in memory for your
                  session and never retained after deletion.
                </p>
              </div>

              <div
                className="rounded-[12px] p-6 sm:p-7 flex flex-col justify-between gap-4 border"
                style={{
                  backgroundColor: "var(--color-paper)",
                  borderColor: "var(--color-mist)",
                }}
              >
                <PdfDropzone
                  label="University Curriculum"
                  kind="curriculum"
                  helperText="Optional text-based PDF. Separates future coursework from urgent gaps."
                  value={curriculumFile}
                  onChange={setCurriculumFile}
                />

                {curriculumFile && (
                  <p className="text-xs" style={{ color: "var(--color-pewter)" }}>
                    Public or authorised curriculum documents only. Course titles, years and source
                    page are stored for audit; grades and private records are never inferred.
                  </p>
                )}
              </div>
            </div>

            {/* Bottom Panel: Academic Context */}
            <div
              className="rounded-[12px] overflow-hidden border"
              style={{
                backgroundColor: "var(--color-paper)",
                borderColor: "var(--color-mist)",
              }}
            >
              {/* Readiness Progress Rail */}
              <div className="h-0.5 w-full" style={{ backgroundColor: "var(--color-fog)" }}>
                <div
                  className="h-full transition-all duration-300"
                  style={{
                    width: canContinue ? "100%" : "35%",
                    backgroundColor: "var(--color-action)",
                  }}
                />
              </div>
              <div className="p-6 sm:p-8 space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
                  <div className="md:col-span-5 space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="block text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                        Academic Status
                      </span>
                      <span className="text-xs" style={{ color: "var(--color-pewter)" }}>
                        Coursework timing
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      {(
                        [
                          { id: "studying", label: "Currently Studying" },
                          { id: "graduated", label: "Graduated" },
                        ] as const
                      ).map((option) => {
                        const active = studyStatus === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setStudyStatus(option.id)}
                            className="rounded-[12px] px-3.5 py-2.5 text-sm font-medium border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
                            style={{
                              backgroundColor: active ? "var(--color-carbon)" : "var(--color-fog)",
                              borderColor: active ? "var(--color-carbon)" : "var(--color-mist)",
                              color: active ? "var(--color-on-action)" : "var(--color-ink)",
                              outlineColor: "var(--color-ember)",
                            }}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-xs leading-relaxed" style={{ color: "var(--color-pewter)" }}>
                      Helps separate completed coursework from upcoming classes. You&apos;ll choose your target role and location in Step 3.
                    </p>
                  </div>

                  <div className="md:col-span-7 space-y-3">
                    {studyStatus === "studying" ? (
                      <>
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="block text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                            Current Year
                          </span>
                          <span className="text-xs tabular-nums" style={{ color: "var(--color-pewter)" }}>
                            Selected: {studyYear}
                          </span>
                        </div>
                        <div className="grid grid-cols-4 gap-2">
                          {Array.from({ length: 8 }, (_, index) => `Year ${index + 1}`).map((year) => {
                            const active = studyYear === year;
                            return (
                              <button
                                key={year}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setStudyYear(year as StudyYear)}
                                className="rounded-[12px] py-2.5 text-xs font-semibold border transition-colors cursor-pointer"
                                style={{
                                  backgroundColor: active ? "var(--color-ember-50)" : "var(--color-paper)",
                                  borderColor: active ? "var(--color-ember)" : "var(--color-mist)",
                                  color: active ? "var(--color-ember)" : "var(--color-graphite)",
                                }}
                              >
                                {year}
                              </button>
                            );
                          })}
                        </div>
                      </>
                    ) : (
                      <div
                        className="rounded-[12px] p-4 border space-y-1"
                        style={{
                          backgroundColor: "var(--color-fog)",
                          borderColor: "var(--color-mist)",
                        }}
                      >
                        <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                          Graduated Profile
                        </p>
                        <p className="text-xs leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                          All extracted skills and any uploaded coursework will be treated as completed when scoring job matches.
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Submit Row */}
                <div
                  className="pt-5 border-t flex flex-wrap items-center justify-between gap-3"
                  style={{ borderColor: "var(--color-mist)" }}
                >
                  <span
                    className="text-xs font-medium"
                    style={{ color: canContinue ? "var(--color-ink)" : "var(--color-pewter)" }}
                  >
                    {canContinue
                      ? "Ready: Review and edit extracted skills in Step 2."
                      : "Upload your CV (PDF) to continue."}
                  </span>
                  <button
                    type="submit"
                    disabled={!canContinue || busy}
                    className="btn-glass-primary px-6 py-2.5 text-sm font-semibold rounded-[12px] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {busy ? "Analyzing your files…" : "Continue to Confirmation"}
                  </button>
                </div>
                {error && (
                  <p role="alert" className="text-sm font-medium" style={{ color: "var(--color-danger)" }}>
                    {error}
                  </p>
                )}
              </div>
            </div>
          </form>
          )}
        </div>
      </main>
    </div>
  );
}
