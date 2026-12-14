import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, IS_DUMMY_MODE, type ApiError } from "../api/client";
import { PlotosMark } from "../components/PlotosMark";
import { safeHttpUrl } from "../utils/url";

interface ShareWallPageProps {
  onBackHome: () => void;
}

interface ShareWallPost {
  id: string;
  fullName: string;
  headline: string;
  university: string;
  major: string;
  linkedinUrl: string | null;
  portfolioUrl: string | null;
  skills: string;
  description: string;
  achievement: string;
  createdAt: string;
}

interface PostForm {
  fullName: string;
  headline: string;
  university: string;
  major: string;
  linkedinUrl: string;
  portfolioUrl: string;
  skills: string;
  description: string;
  achievement: string;
}

const EMPTY_FORM: PostForm = {
  fullName: "",
  headline: "",
  university: "",
  major: "",
  linkedinUrl: "",
  portfolioUrl: "",
  skills: "",
  description: "",
  achievement: "",
};

const DEMO_POSTS: ShareWallPost[] = [
  {
    id: "demo-1",
    fullName: "Ahmad Rizqi",
    headline: "Computer Science Student",
    university: "Universiti Malaya",
    major: "Computer Science",
    linkedinUrl: "https://linkedin.com/in/example",
    portfolioUrl: "https://github.com/example",
    skills: "Python, React, UI/UX",
    description: "Building small tools that make career decisions clearer for students.",
    achievement: "Silver medal · national hackathon; AWS Cloud Practitioner",
    createdAt: new Date().toISOString(),
  },
  {
    id: "demo-2",
    fullName: "Mei Lin Tan",
    headline: "Data Analyst · Final Year",
    university: "Universiti Malaya",
    major: "Statistics",
    linkedinUrl: "https://linkedin.com/in/example",
    portfolioUrl: "https://example.com",
    skills: "SQL, Tableau, R",
    description: "Turning messy public datasets into simple dashboards.",
    achievement: "Published campus mobility study; SAS certification",
    createdAt: new Date().toISOString(),
  },
];

function normalizeUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function splitSkills(value: string): string[] {
  return value
    .split(",")
    .map((skill) => skill.trim())
    .filter(Boolean)
    .slice(0, 12);
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function ShareWallPage({ onBackHome }: ShareWallPageProps) {
  const [posts, setPosts] = useState<ShareWallPost[]>(IS_DUMMY_MODE ? DEMO_POSTS : []);
  const [loading, setLoading] = useState(!IS_DUMMY_MODE);
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState<PostForm>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [tab, setTab] = useState<"wall" | "post">("wall");

  // Inside the 3D building modal, "Back" must close the modal, not leave the
  // page the visitor was exploring.
  const handleBack = () => {
    if (window.parent !== window) {
      window.parent.postMessage({ type: "plotos:close-modal" }, window.location.origin);
      return;
    }
    onBackHome();
  };

  const loadPosts = useCallback(async () => {
    if (IS_DUMMY_MODE) return;
    setLoading(true);
    setLoadError("");
    try {
      const data = await api<ShareWallPost[]>("/sharewall/posts");
      setPosts(data);
    } catch (error) {
      setLoadError((error as ApiError).message || "Could not load the wall.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPosts();
  }, [loadPosts]);

  const update = (field: keyof PostForm) => (
    event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
    setSubmitted(false);
  };

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitError("");

    if (!form.fullName.trim()) {
      setSubmitError("Your full name is required.");
      return;
    }
    const linkedinUrl = normalizeUrl(form.linkedinUrl);
    const portfolioUrl = normalizeUrl(form.portfolioUrl);
    if (form.linkedinUrl.trim() && !linkedinUrl) {
      setSubmitError("LinkedIn must be a valid URL.");
      return;
    }
    if (form.portfolioUrl.trim() && !portfolioUrl) {
      setSubmitError("Portfolio must be a valid URL.");
      return;
    }

    const payload = {
      fullName: form.fullName.trim(),
      headline: form.headline.trim(),
      university: form.university.trim(),
      major: form.major.trim(),
      linkedinUrl,
      portfolioUrl,
      skills: splitSkills(form.skills).join(", "),
      description: form.description.trim(),
      achievement: form.achievement.trim(),
    };

    if (IS_DUMMY_MODE) {
      setPosts((current) => [
        { ...payload, id: `local-${Date.now()}`, createdAt: new Date().toISOString() },
        ...current,
      ]);
      setForm(EMPTY_FORM);
      setSubmitted(true);
      return;
    }

    setSubmitting(true);
    try {
      const created = await api<ShareWallPost>("/sharewall/posts", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setPosts((current) => [created, ...current]);
      setForm(EMPTY_FORM);
      setSubmitted(true);
    } catch (error) {
      setSubmitError((error as ApiError).message || "Could not post your card. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const inputClass =
    "w-full rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-pewter)] transition-colors focus:border-[var(--color-ember)] focus:outline-none focus:ring-[3px] focus:ring-[rgba(55,48,163,0.12)]";
  const labelClass =
    "mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--color-pewter)]";
  const embedded = typeof window !== "undefined" && window.self !== window.top;

  return (
    <div className="workspace-screen min-h-screen bg-[var(--color-canvas)]">
      <header className="sticky top-0 z-30 border-b border-[var(--color-border)] bg-white/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-4 px-5 sm:px-8">
          <button
            type="button"
            onClick={handleBack}
            className="flex items-center gap-2 transition-opacity hover:opacity-80"
            aria-label="Back to Plotos"
          >
            <PlotosMark className="h-6 w-auto" />
            <span className="workspace-wordmark">plotos</span>
          </button>
          {!embedded && (
            <button
              type="button"
              onClick={handleBack}
              className="rounded-[10px] border border-[var(--color-border)] bg-white px-3 py-2 text-sm font-medium text-[var(--color-ink)] transition-colors hover:border-[var(--color-ember-200)] hover:bg-[var(--color-ember-50)]"
            >
              Back
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-5 pb-20 pt-10 sm:px-8 sm:pt-14">
        <div className="mb-9 max-w-2xl">
          <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--color-ember)]">
            Spawn Plaza · Share Wall
          </span>
          <h1 className="mt-3 font-[var(--font-serif)] text-[clamp(38px,5vw,58px)] leading-[1.02] tracking-[-0.03em] text-[var(--color-ink)]">
            Leave your mark.
          </h1>
          <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-[var(--color-graphite)]">
            A public wall for Plotos builders. Post your profile card, then browse who else is
            working on what — universities, skills, portfolios and wins.
          </p>
        </div>

        <div className="mb-7 flex w-full max-w-sm gap-1 rounded-[12px] border border-[var(--color-border)] bg-white p-1">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "wall"}
            onClick={() => setTab("wall")}
            className={`flex-1 rounded-[9px] px-4 py-2 text-sm font-semibold transition-colors ${
              tab === "wall"
                ? "bg-[var(--color-ember)] text-white"
                : "text-[var(--color-graphite)] hover:bg-[var(--color-ember-50)]"
            }`}
          >
            Wall <span className={tab === "wall" ? "text-white/70" : "text-[var(--color-pewter)]"}>· {posts.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "post"}
            onClick={() => setTab("post")}
            className={`flex-1 rounded-[9px] px-4 py-2 text-sm font-semibold transition-colors ${
              tab === "post"
                ? "bg-[var(--color-ember)] text-white"
                : "text-[var(--color-graphite)] hover:bg-[var(--color-ember-50)]"
            }`}
          >
            Post your info
          </button>
        </div>

        <div className="grid items-start gap-8">
          {tab === "wall" ? (
          <section aria-label="Community posts">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                On the wall <span className="text-[var(--color-pewter)]">· {posts.length}</span>
              </h2>
              <button
                type="button"
                onClick={() => void loadPosts()}
                disabled={loading || IS_DUMMY_MODE}
                className="rounded-[9px] border border-[var(--color-border)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--color-graphite)] transition-colors hover:border-[var(--color-ember-200)] hover:text-[var(--color-ember)] disabled:opacity-50"
              >
                {loading ? "Loading…" : "Refresh"}
              </button>
            </div>

            {loadError ? (
              <div className="rounded-[14px] border border-[var(--color-danger-100)] bg-[var(--color-danger-50)] p-5 text-sm text-[var(--color-danger)]">
                {loadError}
              </div>
            ) : null}

            {!loadError && !loading && posts.length === 0 ? (
              <div className="rounded-[16px] border border-dashed border-[var(--color-border)] bg-white p-10 text-center">
                <p className="text-sm font-semibold text-[var(--color-ink)]">The wall is empty.</p>
                <p className="mx-auto mt-2 max-w-sm text-sm text-[var(--color-graphite)]">
                  Be the first builder to post a profile card.
                </p>
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              {posts.map((post) => (
                <article
                  key={post.id}
                  className="group flex flex-col rounded-[16px] border border-[var(--color-border)] bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-[var(--color-ember-200)] hover:shadow-[0_14px_32px_-18px_rgba(55,48,163,0.32)]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate text-[15px] font-semibold text-[var(--color-ink)]">
                        {post.fullName}
                      </h3>
                      {post.headline ? (
                        <p className="mt-0.5 truncate text-[13px] text-[var(--color-graphite)]">
                          {post.headline}
                        </p>
                      ) : null}
                    </div>
                    <span className="shrink-0 text-[11px] text-[var(--color-pewter)]">
                      {formatDate(post.createdAt)}
                    </span>
                  </div>

                  {post.university || post.major ? (
                    <p className="mt-3 text-[12px] leading-relaxed text-[var(--color-pewter)]">
                      {[post.university, post.major].filter(Boolean).join(" · ")}
                    </p>
                  ) : null}

                  {post.description ? (
                    <p className="mt-3 line-clamp-3 text-[13px] leading-relaxed text-[var(--color-graphite)]">
                      {post.description}
                    </p>
                  ) : null}

                  {post.skills ? (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {splitSkills(post.skills).map((skill) => (
                        <span
                          key={skill}
                          className="rounded-full border border-[var(--color-ember-200)] bg-[var(--color-ember-50)] px-2.5 py-1 text-[11px] font-medium text-[var(--color-ember-deep)]"
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {post.achievement ? (
                    <p className="mt-3 rounded-[10px] bg-[var(--color-positive-50)] px-3 py-2 text-[12px] leading-relaxed text-[var(--color-positive)]">
                      {post.achievement}
                    </p>
                  ) : null}

                  {post.linkedinUrl || post.portfolioUrl ? (
                    <div className="mt-auto flex flex-wrap gap-3 pt-4 text-[12px] font-semibold">
                      {post.linkedinUrl ? (
                        <a
                          href={safeHttpUrl(post.linkedinUrl)}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="text-[var(--color-ember)] underline-offset-2 hover:underline"
                        >
                          LinkedIn ↗
                        </a>
                      ) : null}
                      {post.portfolioUrl ? (
                        <a
                          href={safeHttpUrl(post.portfolioUrl)}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="text-[var(--color-ember)] underline-offset-2 hover:underline"
                        >
                          Portfolio ↗
                        </a>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          </section>
          ) : (
          <aside className="mx-auto w-full max-w-xl">
            <form
              onSubmit={handleSubmit}
              className="rounded-[18px] border border-[var(--color-border)] bg-white p-5 shadow-[0_18px_48px_-32px_rgba(15,23,42,0.32)]"
            >
              <div className="mb-5">
                <h2 className="text-base font-semibold text-[var(--color-ink)]">Post your info</h2>
                <p className="mt-1 text-[12px] leading-relaxed text-[var(--color-graphite)]">
                  Public on the Share Wall. Only share links you are happy for others to open.
                </p>
              </div>

              <div className="space-y-3.5">
                <div>
                  <label className={labelClass} htmlFor="sw-name">Full name</label>
                  <input
                    id="sw-name"
                    className={inputClass}
                    value={form.fullName}
                    onChange={update("fullName")}
                    placeholder="Ahmad Rizqi"
                    maxLength={160}
                    required
                  />
                </div>
                <div>
                  <label className={labelClass} htmlFor="sw-headline">Headline</label>
                  <input
                    id="sw-headline"
                    className={inputClass}
                    value={form.headline}
                    onChange={update("headline")}
                    placeholder="Computer Science Student"
                    maxLength={200}
                  />
                </div>
                <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-1">
                  <div>
                    <label className={labelClass} htmlFor="sw-university">University</label>
                    <input
                      id="sw-university"
                      className={inputClass}
                      value={form.university}
                      onChange={update("university")}
                      placeholder="Universiti Malaya"
                      maxLength={200}
                    />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="sw-major">Major</label>
                    <input
                      id="sw-major"
                      className={inputClass}
                      value={form.major}
                      onChange={update("major")}
                      placeholder="Computer Science"
                      maxLength={200}
                    />
                  </div>
                </div>
                <div>
                  <label className={labelClass} htmlFor="sw-linkedin">LinkedIn</label>
                  <input
                    id="sw-linkedin"
                    className={inputClass}
                    value={form.linkedinUrl}
                    onChange={update("linkedinUrl")}
                    placeholder="linkedin.com/in/username"
                    inputMode="url"
                  />
                </div>
                <div>
                  <label className={labelClass} htmlFor="sw-portfolio">Portfolio</label>
                  <input
                    id="sw-portfolio"
                    className={inputClass}
                    value={form.portfolioUrl}
                    onChange={update("portfolioUrl")}
                    placeholder="github.com/username"
                    inputMode="url"
                  />
                </div>
                <div>
                  <label className={labelClass} htmlFor="sw-skills">Skills</label>
                  <input
                    id="sw-skills"
                    className={inputClass}
                    value={form.skills}
                    onChange={update("skills")}
                    placeholder="Python, React, UI/UX"
                    maxLength={500}
                  />
                </div>
                <div>
                  <label className={labelClass} htmlFor="sw-description">Description</label>
                  <textarea
                    id="sw-description"
                    className={`${inputClass} min-h-[86px] resize-y`}
                    value={form.description}
                    onChange={update("description")}
                    placeholder="A short bio about yourself"
                    maxLength={2000}
                  />
                </div>
                <div>
                  <label className={labelClass} htmlFor="sw-achievement">Achievement</label>
                  <textarea
                    id="sw-achievement"
                    className={`${inputClass} min-h-[76px] resize-y`}
                    value={form.achievement}
                    onChange={update("achievement")}
                    placeholder="Awards, projects, certifications"
                    maxLength={2000}
                  />
                </div>
              </div>

              {submitError ? (
                <p className="mt-4 rounded-[10px] border border-[var(--color-danger-100)] bg-[var(--color-danger-50)] px-3 py-2 text-[12px] text-[var(--color-danger)]">
                  {submitError}
                </p>
              ) : null}
              {submitted ? (
                <p className="mt-4 rounded-[10px] border border-[var(--color-positive-100)] bg-[var(--color-positive-50)] px-3 py-2 text-[12px] text-[var(--color-positive)]">
                  Posted. Your card is on the wall.
                </p>
              ) : null}

              <button
                type="submit"
                disabled={submitting}
                className="btn-glass-primary mt-5 inline-flex w-full items-center justify-center rounded-[10px] px-4 py-2.5 text-sm font-semibold disabled:opacity-60"
              >
                {submitting ? "Posting…" : "Post to the wall"}
              </button>
            </form>
          </aside>
          )}
        </div>
      </main>
    </div>
  );
}
