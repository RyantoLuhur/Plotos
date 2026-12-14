import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type {
  D6CareerFit,
  D6ChallengeItem,
  D6EvidenceStatus,
  D6RealityPayload,
  D6RiskItem,
  D6Source,
  D6TradeOffItem,
  DimensionResult,
} from "../types/assessment";
import { safeHttpUrl } from "../utils/url";

interface ExploreD6SectionProps {
  dimension: DimensionResult;
  onRetry: (e: FormEvent) => void;
}

const EVIDENCE_META: Record<
  D6EvidenceStatus,
  { label: string; color: string; bg: string; border: string; symbol: string }
> = {
  SUPPORTED: {
    label: "Supported",
    color: "var(--color-positive)",
    bg: "var(--color-positive-50)",
    border: "var(--color-positive-100)",
    symbol: "✓",
  },
  LIMITED_EVIDENCE: {
    label: "Limited evidence",
    color: "var(--color-warning)",
    bg: "var(--color-warning-50)",
    border: "var(--color-warning-100)",
    symbol: "!",
  },
  CONFLICTING_EVIDENCE: {
    label: "Conflicting sources",
    color: "var(--color-warning)",
    bg: "var(--color-warning-50)",
    border: "var(--color-warning-100)",
    symbol: "⇄",
  },
  INSUFFICIENT_EVIDENCE: {
    label: "Insufficient evidence",
    color: "var(--color-graphite)",
    bg: "var(--color-fog)",
    border: "var(--color-mist)",
    symbol: "?",
  },
};

function D6EditorialHeader({
  status,
  cached,
}: {
  status: D6EvidenceStatus;
  cached?: boolean;
}) {
  const ev = EVIDENCE_META[status] ?? EVIDENCE_META.LIMITED_EVIDENCE;

  return (
    <header className="flex flex-wrap items-end justify-between gap-4 pt-3">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="text-xs font-semibold tracking-wider uppercase"
            style={{ color: "var(--color-warning)" }}
          >
            D6 · Challenges &amp; Trade-offs
          </span>
          <span
            className="inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium"
            style={{
              backgroundColor: "var(--color-warning-50)",
              borderColor: "var(--color-warning-100)",
              color: "var(--color-warning)",
            }}
          >
            Reality check
          </span>
        </div>
        <h2
          style={{
            fontFamily: "var(--font-serif)",
            fontSize: "clamp(28px, 3.2vw, 40px)",
            fontWeight: 400,
            lineHeight: 1.08,
            letterSpacing: "-0.025em",
            color: "var(--color-ink)",
          }}
        >
          The reality behind the role.
        </h2>
        <p className="text-sm leading-relaxed max-w-[58ch]" style={{ color: "var(--color-graphite)" }}>
          Challenges, pressures, and trade-offs documented for this path.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span
          className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium"
          style={{
            backgroundColor: ev.bg,
            borderColor: ev.border,
            color: ev.color,
          }}
        >
          <span aria-hidden="true" className="font-bold">
            {ev.symbol}
          </span>
          <span>{ev.label}</span>
        </span>
        {cached && (
          <span
            className="inline-flex items-center rounded-md border px-2 py-1 text-xs font-medium"
            style={{
              backgroundColor: "var(--color-fog)",
              borderColor: "var(--color-mist)",
              color: "var(--color-graphite)",
            }}
          >
            Cached
          </span>
        )}
      </div>
    </header>
  );
}

function D6LoadingState() {
  return (
    <section
      id="dim-D6"
      className="lg:col-span-12 min-w-0 space-y-5 scroll-mt-24"
      aria-busy="true"
      aria-label="Loading Challenges and Trade-offs"
    >
      <div className="space-y-2 pt-3">
        <div className="h-3.5 w-40 rounded animate-pulse" style={{ backgroundColor: "var(--color-mist)" }} />
        <div className="h-8 w-64 rounded animate-pulse" style={{ backgroundColor: "var(--color-mist)" }} />
      </div>
      <div className="space-y-4">
        {[1, 2, 3].map((row) => (
          <div
            key={row}
            className="rounded-2xl border p-5 space-y-3"
            style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
          >
            <div className="h-4 w-44 rounded animate-pulse" style={{ backgroundColor: "var(--color-mist)" }} />
            <div className="h-3 w-full rounded animate-pulse" style={{ backgroundColor: "var(--color-mist)" }} />
            <div className="h-3 w-4/5 rounded animate-pulse" style={{ backgroundColor: "var(--color-mist)" }} />
          </div>
        ))}
      </div>
    </section>
  );
}

function D6ErrorState({ onRetry }: { onRetry: (e: FormEvent) => void }) {
  return (
    <section id="dim-D6" className="lg:col-span-12 min-w-0 space-y-4 scroll-mt-24">
      <D6EditorialHeader status="INSUFFICIENT_EVIDENCE" />
      <div
        className="rounded-2xl border px-5 py-4 text-sm flex flex-wrap items-center justify-between gap-3"
        style={{
          backgroundColor: "var(--color-danger-50)",
          borderColor: "var(--color-danger-100)",
          color: "var(--color-ink)",
        }}
      >
        <span>Unable to load challenges and trade-offs right now. Other dimensions remain available.</span>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            onRetry({ preventDefault: () => {} } as FormEvent);
          }}
          className="rounded-lg border px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
          style={{
            backgroundColor: "var(--color-paper)",
            borderColor: "var(--color-mist)",
            color: "var(--color-ember)",
          }}
        >
          Retry
        </button>
      </div>
    </section>
  );
}

function D6EmptyState({
  occupation,
  warnings,
  onRetry,
}: {
  occupation?: string;
  warnings?: string[];
  onRetry: (e: FormEvent) => void;
}) {
  const transient = (warnings?.length ?? 0) > 0;
  return (
    <section id="dim-D6" className="lg:col-span-12 min-w-0 space-y-4 scroll-mt-24">
      <D6EditorialHeader status="INSUFFICIENT_EVIDENCE" />
      <div
        className="rounded-2xl border px-5 py-4 text-sm"
        style={{
          backgroundColor: "var(--color-paper)",
          borderColor: "var(--color-mist)",
          color: "var(--color-graphite)",
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="font-semibold" style={{ color: "var(--color-ink)" }}>
              {transient
                ? `Workplace reality research didn't complete${occupation ? ` for ${occupation}` : ""}.`
                : `No verifiable workplace reality sources found${occupation ? ` for ${occupation}` : ""}.`}
            </p>
            <p>
              {transient
                ? "The search or synthesis step failed. Retry to pull fresh sources."
                : "Unsupported challenges, trade-offs, and risks are withheld."}
            </p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              onRetry({ preventDefault: () => {} } as FormEvent);
            }}
            className="rounded-lg border px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
            style={{
              backgroundColor: "var(--color-paper)",
              borderColor: "var(--color-mist)",
              color: "var(--color-ember)",
            }}
          >
            Retry
          </button>
        </div>
      </div>
    </section>
  );
}

interface CategoryItemView {
  id: string;
  title: string;
  description: string;
  detailPrimaryLabel?: string;
  detailPrimary?: string;
  detailSecondaryLabel?: string;
  detailSecondary?: string;
  evidence_status: D6EvidenceStatus;
  source_ids: string[];
}

function RealityCategoryCard({
  title,
  question,
  icon,
  iconColor,
  iconBg,
  iconBorder,
  staggerMs = 0,
  items,
  emptyLabel,
  sourceIndexMap,
  onJumpToSource,
}: {
  title: string;
  question: string;
  icon: ReactNode;
  iconColor: string;
  iconBg: string;
  iconBorder: string;
  staggerMs?: number;
  items: CategoryItemView[];
  emptyLabel: string;
  sourceIndexMap: Map<string, number>;
  onJumpToSource: (sourceId: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const [expandedItems, setExpandedItems] = useState<Record<string, boolean>>({});

  const visible = items.length > 2 && !showAll ? items.slice(0, 2) : items;

  const toggleItem = (id: string) => {
    setExpandedItems((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <section
      className="explore-stagger rounded-2xl border p-5 sm:p-6 space-y-4"
      style={{
        ["--stagger-delay" as string]: `${staggerMs}ms`,
        backgroundColor: "var(--color-paper)",
        borderColor: "var(--color-mist)",
        overflowWrap: "break-word",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className="inline-flex items-center justify-center w-7 h-7 rounded-lg border shrink-0"
            style={{
              backgroundColor: iconBg,
              borderColor: iconBorder,
              color: iconColor,
            }}
          >
            {icon}
          </span>
          <div>
            <h3 className="text-[15px] font-semibold leading-tight" style={{ color: "var(--color-ink)" }}>
              {title}
            </h3>
            <p className="text-xs leading-relaxed mt-0.5" style={{ color: "var(--color-graphite)" }}>
              {question}
            </p>
          </div>
        </div>

        {items.length > 2 && (
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="text-xs font-medium cursor-pointer hover:underline underline-offset-2"
            style={{ color: "var(--color-ember)" }}
          >
            {showAll ? "Show fewer" : `Show ${items.length - 2} more`}
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <p className="text-xs italic pt-3 border-t" style={{ borderColor: "var(--color-mist)", color: "var(--color-graphite)" }}>
          {emptyLabel}
        </p>
      ) : (
        <ul className="divide-y border-t" style={{ borderColor: "var(--color-mist)" }}>
          {visible.map((item) => {
            const ev = EVIDENCE_META[item.evidence_status] ?? EVIDENCE_META.SUPPORTED;
            const isOpen = Boolean(expandedItems[item.id]);
            const hasDetails = Boolean(item.detailPrimary || item.detailSecondary);

            return (
              <li
                key={item.id}
                className="py-4 last:pb-1 grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-6 items-start"
                style={{ borderColor: "var(--color-mist)" }}
              >
                <div className="md:col-span-4 space-y-1">
                  <p className="text-sm font-semibold leading-snug" style={{ color: "var(--color-ink)" }}>
                    {item.title}
                  </p>
                  {item.evidence_status !== "SUPPORTED" && (
                    <span className="inline-block text-[11px] font-medium" style={{ color: ev.color }}>
                      {ev.symbol} {ev.label}
                    </span>
                  )}
                </div>

                <div className="md:col-span-8 space-y-2">
                  <p className="text-sm leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                    {item.description}
                  </p>

                  {isOpen && hasDetails && (
                    <div
                      className="rounded-lg border px-3.5 py-2.5 space-y-1 text-xs leading-relaxed"
                      style={{
                        backgroundColor: "var(--color-fog)",
                        borderColor: "var(--color-mist)",
                        color: "var(--color-graphite)",
                      }}
                    >
                      {item.detailPrimary && (
                        <p>
                          <strong style={{ color: "var(--color-ink)" }}>
                            {item.detailPrimaryLabel}:{" "}
                          </strong>
                          {item.detailPrimary}
                        </p>
                      )}
                      {item.detailSecondary && (
                        <p>
                          <strong style={{ color: "var(--color-ink)" }}>
                            {item.detailSecondaryLabel}:{" "}
                          </strong>
                          {item.detailSecondary}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex flex-wrap items-center gap-1">
                      {item.source_ids.map((sid) => {
                        const num = sourceIndexMap.get(sid);
                        if (!num) return null;
                        return (
                          <button
                            key={sid}
                            type="button"
                            onClick={() => onJumpToSource(sid)}
                            className="inline-flex items-center justify-center min-w-[20px] h-[20px] px-1.5 rounded text-[10px] font-bold border cursor-pointer"
                            style={{
                              borderColor: "var(--color-mist)",
                              backgroundColor: "var(--color-fog)",
                              color: "var(--color-ink)",
                            }}
                            title={`Open source ${num}`}
                            aria-label={`Open source ${num} for ${item.title}`}
                          >
                            {num}
                          </button>
                        );
                      })}
                    </div>

                    {hasDetails && (
                      <button
                        type="button"
                        onClick={() => toggleItem(item.id)}
                        aria-expanded={isOpen}
                        className="text-xs font-medium cursor-pointer hover:underline underline-offset-2"
                        style={{ color: "var(--color-ember)" }}
                      >
                        {isOpen ? "Hide details" : "Details"}
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function CareerFitInsights({ careerFit }: { careerFit: D6CareerFit }) {
  const hasThrive = careerFit.may_thrive.length > 0;
  const hasChallenging = careerFit.may_find_challenging.length > 0;
  if (!hasThrive && !hasChallenging) return null;

  return (
    <section
      className="explore-stagger rounded-2xl border p-6 space-y-4"
      style={{
        ["--stagger-delay" as string]: "180ms",
        backgroundColor: "var(--color-paper)",
        borderColor: "var(--color-mist)",
      }}
    >
      <div className="space-y-1">
        <h3
          style={{
            fontFamily: "var(--font-serif)",
            fontSize: "24px",
            fontWeight: 400,
            lineHeight: 1.15,
            letterSpacing: "-0.02em",
            color: "var(--color-ink)",
          }}
        >
          Who might thrive in this career?
        </h3>
        <p className="text-xs leading-relaxed" style={{ color: "var(--color-graphite)" }}>
          Work-style considerations derived from the evidence above, not a personality score or verdict.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div
          className="rounded-xl border p-4 space-y-2"
          style={{
            backgroundColor: "var(--color-positive-50)",
            borderColor: "var(--color-positive-100)",
          }}
        >
          <h4 className="text-sm font-semibold" style={{ color: "var(--color-positive)" }}>
            May suit people who...
          </h4>
          {hasThrive ? (
            <ul className="space-y-1.5 text-xs leading-relaxed" style={{ color: "var(--color-ink)" }}>
              {careerFit.may_thrive.map((item, idx) => (
                <li key={idx}>• {item.description}</li>
              ))}
            </ul>
          ) : (
            <p className="text-xs italic" style={{ color: "var(--color-graphite)" }}>
              No considerations available from current evidence.
            </p>
          )}
        </div>

        <div
          className="rounded-xl border p-4 space-y-2"
          style={{
            backgroundColor: "var(--color-warning-50)",
            borderColor: "var(--color-warning-100)",
          }}
        >
          <h4 className="text-sm font-semibold" style={{ color: "var(--color-warning)" }}>
            May find it challenging if...
          </h4>
          {hasChallenging ? (
            <ul className="space-y-1.5 text-xs leading-relaxed" style={{ color: "var(--color-ink)" }}>
              {careerFit.may_find_challenging.map((item, idx) => (
                <li key={idx}>• {item.description}</li>
              ))}
            </ul>
          ) : (
            <p className="text-xs italic" style={{ color: "var(--color-graphite)" }}>
              No considerations available from current evidence.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function D6EvidenceSources({
  sources,
  activeSourceId,
  expanded,
  onToggleExpand,
  onSelectSource,
}: {
  sources: D6Source[];
  activeSourceId: string | null;
  expanded: boolean;
  onToggleExpand: () => void;
  onSelectSource: (id: string) => void;
}) {
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (expanded && activeSourceId && itemRefs.current[activeSourceId]) {
      itemRefs.current[activeSourceId]?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [expanded, activeSourceId]);

  if (sources.length === 0) return null;

  return (
    <div className="space-y-2.5">
      <button
        type="button"
        onClick={onToggleExpand}
        aria-expanded={expanded}
        aria-controls="d6-evidence-sources"
        className="inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium cursor-pointer"
        style={{
          backgroundColor: "var(--color-paper)",
          borderColor: "var(--color-mist)",
          color: "var(--color-ink)",
        }}
      >
        <span>
          {expanded ? "Hide" : "View"} {sources.length} source{sources.length !== 1 ? "s" : ""}
        </span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`transition-transform ${expanded ? "rotate-180" : ""}`}
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {expanded && (
        <div id="d6-evidence-sources" className="grid grid-cols-1 md:grid-cols-2 gap-3" aria-label="D6 evidence sources">
          {sources.map((src, idx) => {
            const isActive = activeSourceId === src.id;
            return (
              <div
                key={src.id}
                ref={(el) => {
                  itemRefs.current[src.id] = el;
                }}
                onClick={() => onSelectSource(src.id)}
                className="rounded-xl border p-3.5 space-y-2 cursor-pointer"
                style={{
                  borderColor: isActive ? "var(--color-ember)" : "var(--color-mist)",
                  backgroundColor: isActive ? "var(--color-ember-50)" : "var(--color-paper)",
                  overflowWrap: "break-word",
                }}
              >
                <div className="flex items-start gap-2.5">
                  <span
                    className="shrink-0 inline-flex items-center justify-center w-5 h-5 rounded text-[10px] font-bold border mt-0.5"
                    style={{
                      borderColor: "var(--color-mist)",
                      backgroundColor: "var(--color-fog)",
                      color: "var(--color-ink)",
                    }}
                  >
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold leading-snug" style={{ color: "var(--color-ink)" }}>
                      {src.title}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px]" style={{ color: "var(--color-graphite)" }}>
                      <a
                        href={safeHttpUrl(src.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="underline hover:opacity-80"
                        style={{ color: "var(--color-ember)" }}
                      >
                        {src.domain}
                      </a>
                      <span>· {src.retrieved_at}</span>
                    </div>
                  </div>
                </div>
                {src.supporting_excerpt && (
                  <p
                    className="text-xs rounded-lg border px-2.5 py-2 leading-relaxed line-clamp-3"
                    style={{
                      backgroundColor: "var(--color-fog)",
                      borderColor: "var(--color-mist)",
                      color: "var(--color-graphite)",
                    }}
                  >
                    &ldquo;{src.supporting_excerpt}&rdquo;
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ExploreD6Section({ dimension, onRetry }: ExploreD6SectionProps) {
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const [activeSourceId, setActiveSourceId] = useState<string | null>(null);

  const d6: D6RealityPayload | null | undefined = dimension.d6Reality;

  const sourceIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    (d6?.sources ?? []).forEach((s, i) => map.set(s.id, i + 1));
    return map;
  }, [d6]);

  if (dimension.status === "queued") {
    return <D6LoadingState />;
  }

  if (dimension.status === "error") {
    return <D6ErrorState onRetry={onRetry} />;
  }

  const hasAnyItem = Boolean(
    d6 &&
      (d6.challenges.length > 0 ||
        d6.trade_offs.length > 0 ||
        d6.risks_and_responsibilities.length > 0)
  );

  if (!d6 || !hasAnyItem || d6.overall_evidence_status === "INSUFFICIENT_EVIDENCE") {
    return (
      <D6EmptyState
        occupation={d6?.occupation}
        warnings={d6?.warnings}
        onRetry={onRetry}
      />
    );
  }

  const handleJumpToSource = (sourceId: string) => {
    setActiveSourceId(sourceId);
    setSourcesExpanded(true);
  };

  return (
    <section
      id="dim-D6"
      className="lg:col-span-12 min-w-0 space-y-5 scroll-mt-24"
      style={{ overflowWrap: "break-word" }}
    >
      <D6EditorialHeader status={d6.overall_evidence_status} cached={d6.cached} />

      <div className="space-y-4">
        <RealityCategoryCard
          title="Workplace challenges"
          question="What makes the daily work difficult?"
          staggerMs={0}
          iconColor="var(--color-warning)"
          iconBg="var(--color-warning-50)"
          iconBorder="var(--color-warning-100)"
          icon={
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          }
          items={(d6.challenges as D6ChallengeItem[]).map((c) => ({
            id: c.id,
            title: c.title,
            description: c.description,
            detailPrimaryLabel: "Why it occurs",
            detailPrimary: c.why_it_occurs,
            detailSecondaryLabel: "Workplace impact",
            detailSecondary: c.impact,
            evidence_status: c.evidence_status,
            source_ids: c.source_ids,
          }))}
          emptyLabel="Insufficient evidence for workplace challenges."
          sourceIndexMap={sourceIndexMap}
          onJumpToSource={handleJumpToSource}
        />

        <RealityCategoryCard
          title="Career trade-offs"
          question="What might you need to accept or prioritize?"
          staggerMs={60}
          iconColor="var(--color-ember)"
          iconBg="var(--color-ember-50)"
          iconBorder="var(--color-ember-200)"
          icon={
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3v18" />
              <path d="M6 7h12" />
              <path d="M3 14h6l-3-7-3 7Z" />
              <path d="M15 14h6l-3-7-3 7Z" />
            </svg>
          }
          items={(d6.trade_offs as D6TradeOffItem[]).map((t) => ({
            id: t.id,
            title: t.title,
            description: t.description,
            detailPrimaryLabel: "Why it may occur",
            detailPrimary: t.why_it_occurs,
            detailSecondaryLabel: "Possible implication",
            detailSecondary: t.implication,
            evidence_status: t.evidence_status,
            source_ids: t.source_ids,
          }))}
          emptyLabel="Insufficient evidence for career trade-offs."
          sourceIndexMap={sourceIndexMap}
          onJumpToSource={handleJumpToSource}
        />

        <RealityCategoryCard
          title="Risks & responsibilities"
          question="What are you accountable for?"
          staggerMs={120}
          iconColor="var(--color-danger)"
          iconBg="var(--color-danger-50)"
          iconBorder="var(--color-danger-100)"
          icon={
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
              <path d="M12 8v4" />
              <path d="M12 16h.01" />
            </svg>
          }
          items={(d6.risks_and_responsibilities as D6RiskItem[]).map((r) => ({
            id: r.id,
            title: r.title,
            description: r.description,
            detailPrimaryLabel: "Professional implication",
            detailPrimary: r.implication,
            evidence_status: r.evidence_status,
            source_ids: r.source_ids,
          }))}
          emptyLabel="Insufficient evidence for professional risks."
          sourceIndexMap={sourceIndexMap}
          onJumpToSource={handleJumpToSource}
        />
      </div>

      <CareerFitInsights careerFit={d6.career_fit} />

      <D6EvidenceSources
        sources={d6.sources}
        activeSourceId={activeSourceId}
        expanded={sourcesExpanded}
        onToggleExpand={() => setSourcesExpanded((prev) => !prev)}
        onSelectSource={setActiveSourceId}
      />
    </section>
  );
}
