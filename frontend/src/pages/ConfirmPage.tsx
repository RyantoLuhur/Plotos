import { useState } from "react";
import { TabLoadingSkeleton } from "../components/TabLoadingSkeleton";
import { WorkspaceStepper } from "../components/WorkspaceStepper";
import {
  type CourseItem,
  type IntakePayload,
  type ProfileEntry,
  type SkillItem,
} from "../types/assessment";

interface ConfirmPageProps {
  intake: IntakePayload;
  skills: SkillItem[];
  education: ProfileEntry[];
  projects: ProfileEntry[];
  experience: ProfileEntry[];
  courses: CourseItem[];
  onUpdateSkills: React.Dispatch<React.SetStateAction<SkillItem[]>>;
  onUpdateEducation: React.Dispatch<React.SetStateAction<ProfileEntry[]>>;
  onUpdateProjects: React.Dispatch<React.SetStateAction<ProfileEntry[]>>;
  onUpdateExperience: React.Dispatch<React.SetStateAction<ProfileEntry[]>>;
  onUpdateCourses: React.Dispatch<React.SetStateAction<CourseItem[]>>;
  onNavigateStep: (step: 1 | 2 | 3 | 4 | 5) => void;
  onConfirm: () => void | Promise<void>;
  onDeleteCvData?: () => void | Promise<void>;
  onBackHome: () => void;
  confirmBusy?: boolean;
  confirmError?: string;
  extractionNotice?: string | null;
  sampleNotice?: string | null;
}

type ProfileTab = "skills" | "education" | "projects" | "experience" | "courses";

export function ConfirmPage({
  intake,
  skills,
  education,
  projects,
  experience,
  courses,
  onUpdateSkills,
  onUpdateEducation,
  onUpdateProjects,
  onUpdateExperience,
  onUpdateCourses,
  onNavigateStep,
  onConfirm,
  onDeleteCvData,
  onBackHome,
  confirmBusy = false,
  confirmError = "",
  extractionNotice = null,
  sampleNotice = null,
}: ConfirmPageProps) {
  const [activeTab, setActiveTab] = useState<ProfileTab>("skills");
  const [validationError, setValidationError] = useState<string | null>(null);

  const hasEmptySkillName = skills.some((s) => s.name.trim().length === 0);

  const updateSkill = (id: string, patch: Partial<SkillItem>) => {
    setValidationError(null);
    onUpdateSkills((prev) => prev.map((sk) => (sk.id === id ? { ...sk, ...patch } : sk)));
  };

  const addSkill = () => {
    setValidationError(null);
    onUpdateSkills((prev) => [
      ...prev,
      {
        id: `sk-${Date.now()}`,
        name: "",
        level: "Beginner",
        evidenceType: "Self-assessed",
        confirmed: true,
        evidenceNote: "Added manually during confirmation.",
      },
    ]);
  };

  const handleConfirmClick = () => {
    if (skills.length === 0 && courses.length === 0) {
      setValidationError("Add at least one skill or curriculum course before continuing.");
      setActiveTab(intake.cvFile ? "skills" : "courses");
      return;
    }
    if (hasEmptySkillName) {
      setValidationError("Please fill in or remove any blank skill rows before continuing.");
      setActiveTab("skills");
      return;
    }
    onConfirm();
  };

  const renderEntryEditor = (
    items: ProfileEntry[],
    setItems: React.Dispatch<React.SetStateAction<ProfileEntry[]>>,
    addLabel: string,
    titlePlaceholder: string,
    subtitlePlaceholder: string,
    detailPlaceholder: string,
  ) => (
    <div className="space-y-3">
      {items.length === 0 ? (
        <p className="text-xs py-2" style={{ color: "var(--color-pewter)" }}>
          No items extracted yet. Add one below if needed.
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {items.map((item) => (
            <div
              key={item.id}
              className="rounded-[12px] p-3.5 space-y-2 border"
              style={{
                backgroundColor: "var(--color-warm-fog)",
                borderColor: "var(--color-mist)",
              }}
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={item.title}
                  placeholder={titlePlaceholder}
                  onChange={(e) =>
                    setItems((prev) =>
                      prev.map((x) => (x.id === item.id ? { ...x, title: e.target.value } : x)),
                    )
                  }
                  className="flex-1 rounded-[8px] px-2.5 py-1.5 text-xs sm:text-sm font-semibold border focus:outline-none focus:border-[var(--color-ember)]"
                  style={{
                    backgroundColor: "var(--color-paper)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-ink)",
                  }}
                />
                <button
                  type="button"
                  aria-label="Remove entry"
                  onClick={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}
                  className="shrink-0 text-sm font-medium px-2 py-1 rounded hover:bg-[var(--color-fog)] cursor-pointer"
                  style={{ color: "var(--color-pewter)" }}
                >
                  ×
                </button>
              </div>
              <input
                type="text"
                value={item.subtitle}
                placeholder={subtitlePlaceholder}
                onChange={(e) =>
                  setItems((prev) =>
                    prev.map((x) => (x.id === item.id ? { ...x, subtitle: e.target.value } : x)),
                  )
                }
                className="w-full rounded-[8px] px-2.5 py-1.5 text-xs border focus:outline-none focus:border-[var(--color-ember)]"
                style={{
                  backgroundColor: "var(--color-paper)",
                  borderColor: "var(--color-mist)",
                  color: "var(--color-ink)",
                }}
              />
              <input
                type="text"
                value={item.detail}
                placeholder={detailPlaceholder}
                onChange={(e) =>
                  setItems((prev) =>
                    prev.map((x) => (x.id === item.id ? { ...x, detail: e.target.value } : x)),
                  )
                }
                className="w-full rounded-[8px] px-2.5 py-1.5 text-xs border focus:outline-none focus:border-[var(--color-ember)]"
                style={{
                  backgroundColor: "var(--color-paper)",
                  borderColor: "var(--color-mist)",
                  color: "var(--color-ink)",
                }}
              />
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={() =>
          setItems((prev) => [
            ...prev,
            { id: `entry-${Date.now()}`, title: "", subtitle: "", detail: "" },
          ])
        }
        className="text-xs font-semibold px-3.5 py-2 rounded-[10px] border transition-colors cursor-pointer"
        style={{
          backgroundColor: "var(--color-paper)",
          borderColor: "var(--color-mist)",
          color: "var(--color-ink)",
        }}
      >
        + {addLabel}
      </button>
    </div>
  );

  return (
    <div className="workspace-screen min-h-screen flex flex-col" style={{ backgroundColor: "var(--color-fog)" }}>
      <WorkspaceStepper
        currentStep={2}
        onNavigateStep={onNavigateStep}
        onBackHome={onBackHome}
      />

      <main className="flex-1 py-10 sm:py-14">
        <div className="max-w-[1100px] mx-auto px-5 sm:px-8 space-y-6">
          {/* Header */}
          <div className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ember)" }}>
              Step 02 · Confirmation
            </p>
            <h1
              className="text-3xl sm:text-4xl font-semibold leading-[1.15]"
              style={{ color: "var(--color-ink)", letterSpacing: "-0.02em" }}
            >
              Confirm Your Profile &amp; Courses
            </h1>
            <p className="text-base leading-relaxed max-w-[66ch]" style={{ color: "var(--color-graphite)" }}>
              {intake.cvFile ? (
                <>
                  Review extracted items from <strong style={{ color: "var(--color-ink)" }}>{intake.cvFile.name}</strong>.
                  Link a project for <strong style={{ color: "var(--color-ink)" }}>High</strong> confidence,
                  or confirm CV mentions to move them to <strong style={{ color: "var(--color-ink)" }}>Medium</strong>.
                </>
              ) : (
                <>Review your profile and curriculum before searching live job postings.</>
              )}
            </p>
          </div>

          {sampleNotice && (
            <div
              role="status"
              className="rounded-[12px] px-4 py-3 border text-xs font-medium"
              style={{
                backgroundColor: "var(--color-fog)",
                borderColor: "var(--color-ink)",
                color: "var(--color-ink)",
              }}
            >
              {sampleNotice}
            </div>
          )}

          {!(intake.cvFile?.isSample || intake.curriculumFile?.isSample) && extractionNotice && (
            <div
              className="rounded-[12px] px-4 py-3 border text-xs"
              style={{
                backgroundColor: "var(--color-paper)",
                borderColor: "var(--color-mist)",
                color: "var(--color-graphite)",
              }}
            >
              {extractionNotice}
            </div>
          )}

          {confirmBusy ? (
            <TabLoadingSkeleton
              title="Saving confirmed profile…"
              subtitle="Locking your reviewed skills, projects, and coursework before job matching."
              variant="form"
            />
          ) : (
          <>
          {/* Extracted Profile & Coursework Editor */}
          <section
            className="rounded-[12px] p-6 sm:p-8 space-y-5 border"
            style={{
              backgroundColor: "var(--color-paper)",
              borderColor: "var(--color-mist)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold" style={{ color: "var(--color-ink)" }}>
                Extracted Profile Editor
              </h2>

              <div
                role="tablist"
                aria-label="Profile and curriculum sections"
                className="inline-flex flex-wrap rounded-[12px] p-1 gap-1 border"
                style={{
                  backgroundColor: "var(--color-fog)",
                  borderColor: "var(--color-mist)",
                }}
              >
                {(
                  [
                    { id: "skills", label: `Skills (${skills.length})` },
                    { id: "education", label: `Education (${education.length})` },
                    { id: "projects", label: `Projects (${projects.length})` },
                    { id: "experience", label: `Experience (${experience.length})` },
                    ...(intake.curriculumFile
                      ? [{ id: "courses", label: `Courses (${courses.length})` } as const]
                      : []),
                  ] as const
                ).map((tab) => {
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      role="tab"
                      type="button"
                      aria-selected={active}
                      onClick={() => setActiveTab(tab.id)}
                      className="px-3 py-1.5 rounded-[6px] text-xs font-semibold transition-colors cursor-pointer"
                      style={{
                        backgroundColor: active ? "var(--color-carbon)" : "transparent",
                        color: active ? "var(--color-on-action)" : "var(--color-graphite)",
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {activeTab === "skills" && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {skills.map((sk) => (
                    <div
                      key={sk.id}
                      className="rounded-[10px] px-2.5 py-2 border flex items-center gap-2"
                      style={{
                        backgroundColor: "var(--color-warm-fog)",
                        borderColor:
                          sk.name.trim() === "" ? "var(--color-ember)" : "var(--color-mist)",
                      }}
                    >
                      <input
                        type="text"
                        value={sk.name}
                        placeholder="Skill name"
                        aria-label="Skill name"
                        onChange={(e) => updateSkill(sk.id, { name: e.target.value })}
                        className="min-w-0 flex-1 rounded-[8px] px-2.5 py-1.5 text-xs sm:text-sm font-medium border focus:outline-none focus:border-[var(--color-ember)]"
                        style={{
                          backgroundColor: "var(--color-paper)",
                          borderColor: "var(--color-mist)",
                          color: "var(--color-ink)",
                        }}
                      />
                      <button
                        type="button"
                        aria-label={`Remove ${sk.name || "skill"}`}
                        onClick={() => {
                          setValidationError(null);
                          onUpdateSkills((prev) => prev.filter((item) => item.id !== sk.id));
                        }}
                        className="shrink-0 text-sm font-medium px-2 py-1 rounded hover:bg-[var(--color-fog)] cursor-pointer"
                        style={{ color: "var(--color-pewter)" }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={addSkill}
                  className="text-xs font-semibold px-3.5 py-2 rounded-[12px] border transition-colors cursor-pointer"
                  style={{
                    backgroundColor: "var(--color-paper)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-ink)",
                  }}
                >
                  + Add Skill
                </button>
              </div>
            )}

            {activeTab === "education" &&
              renderEntryEditor(
                education,
                onUpdateEducation,
                "Add Education",
                "Degree / Programme",
                "University & Graduation Year",
                "Relevant coursework or focus",
              )}

            {activeTab === "projects" &&
              renderEntryEditor(
                projects,
                onUpdateProjects,
                "Add Project",
                "Project Name",
                "Tools / Skills used",
                "Brief description or GitHub link",
              )}

            {activeTab === "experience" &&
              renderEntryEditor(
                experience,
                onUpdateExperience,
                "Add Experience",
                "Role / Position",
                "Organization & Dates",
                "Key responsibilities or outcomes",
              )}

            {activeTab === "courses" && intake.curriculumFile && (() => {
              const yearGroups = Array.from(
                new Set([
                  "Year 1",
                  "Year 2",
                  "Year 3",
                  "Year 4",
                  ...courses.map((c) => c.year || "Unassigned"),
                ]),
              ).filter((yr) => ["Year 1", "Year 2", "Year 3", "Year 4"].includes(yr) || courses.some((c) => (c.year || "Unassigned") === yr));

              return (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                      Extracted from <strong style={{ color: "var(--color-ink)" }}>{intake.curriculumFile.name}</strong> (course title + year).
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateCourses((prev) => [
                          ...prev,
                          { id: `crs-${Date.now()}`, courseName: "", year: intake.studyYear },
                        ])
                      }
                      className="text-xs font-semibold px-3 py-1.5 rounded-[10px] border transition-colors cursor-pointer"
                      style={{
                        backgroundColor: "var(--color-paper)",
                        borderColor: "var(--color-mist)",
                        color: "var(--color-ink)",
                      }}
                    >
                      + Add Course
                    </button>
                  </div>

                  <div className="space-y-4">
                    {yearGroups.map((yr) => {
                      const groupCourses = courses.filter((c) => (c.year || "Unassigned") === yr);
                      return (
                        <div
                          key={yr}
                          className="rounded-[12px] border p-4 space-y-3"
                          style={{ backgroundColor: "var(--color-warm-fog)", borderColor: "var(--color-mist)" }}
                        >
                          <div className="flex items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: "var(--color-mist)" }}>
                            <div className="flex items-center gap-2">
                              <h3 className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ink)" }}>
                                {yr}
                              </h3>
                              <span
                                className="text-[11px] font-semibold px-2 py-0.5 rounded-[6px] tabular-nums"
                                style={{ backgroundColor: "var(--color-paper)", color: "var(--color-graphite)" }}
                              >
                                {groupCourses.length}
                              </span>
                            </div>
                            {yr !== "Unassigned" && (
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateCourses((prev) => [
                                    ...prev,
                                    {
                                      id: `crs-${Date.now()}`,
                                      courseName: "",
                                      year: yr as CourseItem["year"],
                                    },
                                  ])
                                }
                                className="text-[11px] font-semibold px-2.5 py-1 rounded-[8px] border transition-colors cursor-pointer"
                                style={{
                                  backgroundColor: "var(--color-paper)",
                                  borderColor: "var(--color-mist)",
                                  color: "var(--color-ink)",
                                }}
                              >
                                + Add to {yr}
                              </button>
                            )}
                          </div>

                          {groupCourses.length === 0 ? (
                            <p className="text-xs" style={{ color: "var(--color-pewter)" }}>
                              No courses in {yr}
                            </p>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                              {groupCourses.map((course) => (
                                <div key={course.id} className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={course.courseName}
                                    placeholder="Course title"
                                    aria-label="Course title"
                                    onChange={(e) =>
                                      onUpdateCourses((prev) =>
                                        prev.map((c) =>
                                          c.id === course.id ? { ...c, courseName: e.target.value } : c,
                                        ),
                                      )
                                    }
                                    className="min-w-0 flex-1 rounded-[8px] px-2.5 py-1.5 text-xs font-medium border focus:outline-none focus:border-[var(--color-ember)]"
                                    style={{
                                      backgroundColor: "var(--color-paper)",
                                      borderColor: "var(--color-mist)",
                                      color: "var(--color-ink)",
                                    }}
                                  />
                                  <button
                                    type="button"
                                    aria-label={`Remove ${course.courseName || "course"}`}
                                    onClick={() =>
                                      onUpdateCourses((prev) => prev.filter((c) => c.id !== course.id))
                                    }
                                    className="shrink-0 text-xs px-1.5 py-1 rounded hover:bg-[var(--color-fog)] cursor-pointer"
                                    style={{ color: "var(--color-pewter)" }}
                                  >
                                    ×
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </section>

          {!intake.curriculumFile && (
            <div
              className="rounded-[12px] px-5 py-4 border text-xs flex flex-wrap items-center justify-between gap-2"
              style={{
                backgroundColor: "var(--color-paper)",
                borderColor: "var(--color-mist)",
                color: "var(--color-graphite)",
              }}
            >
              <span>No curriculum uploaded. Analysis will run using your CV skills only.</span>
              <button
                type="button"
                onClick={() => onNavigateStep(1)}
                className="font-semibold underline underline-offset-2 cursor-pointer"
                style={{ color: "var(--color-ember)" }}
              >
                Add curriculum in Step 1
              </button>
            </div>
          )}

          {validationError && (
            <p role="alert" className="text-xs font-semibold" style={{ color: "var(--color-ember)" }}>
              {validationError}
            </p>
          )}

          {/* Primary Action Bar */}
          <div
            className="rounded-[12px] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 border"
            style={{
              backgroundColor: "var(--color-paper)",
              borderColor: "var(--color-mist)",
            }}
          >
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigateStep(1)}
                className="px-4 py-2.5 text-sm font-medium rounded-[12px] border transition-colors cursor-pointer"
                style={{
                  backgroundColor: "var(--color-paper)",
                  borderColor: "var(--color-mist)",
                  color: "var(--color-ink)",
                }}
              >
                Back to Intake
              </button>
              {onDeleteCvData && (
                <button
                  type="button"
                  onClick={() => void onDeleteCvData()}
                  disabled={confirmBusy}
                  className="px-4 py-2.5 text-xs font-semibold rounded-[12px] border transition-colors cursor-pointer"
                  style={{
                    backgroundColor: "var(--color-danger-50)",
                    borderColor: "var(--color-danger-100)",
                    color: "var(--color-danger)",
                  }}
                >
                  Delete CV data
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={handleConfirmClick}
              disabled={confirmBusy}
              className="btn-glass-primary inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold rounded-[12px] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <span>{confirmBusy ? "Saving profile…" : "Next"}</span>
              {!confirmBusy && (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                  <path
                    d="M3 7h8M7.5 3.5 11 7l-3.5 3.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </button>
          </div>
          {confirmError && <p role="alert" className="mt-3 text-sm font-medium" style={{ color: "var(--color-danger)" }}>{confirmError}</p>}
          </>
          )}
        </div>
      </main>
    </div>
  );
}
