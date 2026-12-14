interface TabLoadingSkeletonProps {
  title: string;
  subtitle?: string;
  variant?: "form" | "cards" | "two-col";
}

/** Shared processing skeleton that locks interactive tab content while async/LLM work runs. */
export function TabLoadingSkeleton({
  title,
  subtitle,
  variant = "two-col",
}: TabLoadingSkeletonProps) {
  return (
    <section
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={title}
      className="space-y-6"
    >
      <div
        className="rounded-[12px] border px-4 py-3.5 flex items-center gap-3"
        style={{
          backgroundColor: "var(--color-paper)",
          borderColor: "var(--color-mist)",
        }}
      >
        <span
          className="inline-block w-4 h-4 border-2 border-transparent border-t-current rounded-full animate-spin shrink-0"
          style={{ color: "var(--color-ember)" }}
          aria-hidden="true"
        />
        <div className="min-w-0">
          <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
            {title}
          </p>
          {subtitle && (
            <p className="text-xs leading-relaxed" style={{ color: "var(--color-graphite)" }}>
              {subtitle}
            </p>
          )}
        </div>
      </div>

      {variant === "form" && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className="rounded-[12px] border p-6 space-y-3"
                style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
              >
                <div className="h-4 w-32 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                <div className="h-24 w-full rounded-[10px] animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                <div className="h-3 w-3/4 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
              </div>
            ))}
          </div>
          <div
            className="rounded-[12px] border p-6 space-y-3"
            style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
          >
            <div className="h-4 w-44 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
            <div className="h-10 w-full rounded-lg animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
          </div>
        </div>
      )}

      {variant === "cards" && (
        <div className="space-y-3">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="rounded-[12px] border p-5 space-y-3"
              style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="h-5 w-48 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                  <div className="h-3.5 w-64 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                </div>
                <div className="h-8 w-16 rounded-md animate-pulse shrink-0" style={{ backgroundColor: "var(--color-fog)" }} />
              </div>
              <div className="flex gap-2">
                <div className="h-5 w-16 rounded-full animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                <div className="h-5 w-20 rounded-full animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                <div className="h-5 w-14 rounded-full animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
              </div>
            </div>
          ))}
        </div>
      )}

      {variant === "two-col" && (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-8 items-start">
          <div className="min-w-0 space-y-4">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="rounded-[12px] border p-5 space-y-3"
                style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-2 flex-1">
                    <div className="flex items-center gap-2">
                      <div className="h-5 w-36 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                      <div className="h-5 w-20 rounded-full animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                    </div>
                    <div className="h-3.5 w-3/4 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                  </div>
                  <div className="h-8 w-28 rounded-[8px] animate-pulse shrink-0" style={{ backgroundColor: "var(--color-fog)" }} />
                </div>
                <div className="h-2 w-full rounded-full animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
              </div>
            ))}
          </div>
          <aside className="space-y-4">
            <div
              className="rounded-[14px] border p-5 space-y-4"
              style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
            >
              <div className="flex items-baseline justify-between gap-3">
                <div className="space-y-2">
                  <div className="h-3 w-20 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                  <div className="h-8 w-16 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                </div>
                <div className="space-y-2 flex flex-col items-end">
                  <div className="h-3 w-16 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                  <div className="h-6 w-10 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                </div>
              </div>
              <div className="pt-3 border-t space-y-2.5" style={{ borderColor: "var(--color-fog)" }}>
                {[0, 1, 2].map((rowIdx) => (
                  <div key={rowIdx} className="flex items-center justify-between">
                    <div className="h-3.5 w-28 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                    <div className="h-3.5 w-6 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}
