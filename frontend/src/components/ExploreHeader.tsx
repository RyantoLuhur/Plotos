import { PlotosMark } from "./PlotosMark";

interface ExploreHeaderProps {
  onBackHome: () => void;
}

export function ExploreHeader({ onBackHome }: ExploreHeaderProps) {
  const embedded = typeof window !== "undefined" && window.self !== window.top;
  return (
    <header
      className="sticky top-0 z-30 border-b"
      style={{
        backgroundColor: "var(--color-paper)",
        borderColor: "var(--color-mist)",
      }}
    >
      <div className="max-w-[1200px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBackHome}
          className="flex items-center gap-2 transition-opacity hover:opacity-80 cursor-pointer"
          style={{ color: "var(--color-ink)" }}
        >
          <PlotosMark />
          <span className="workspace-wordmark">plotos</span>
        </button>
        {!embedded && (
          <button
            type="button"
            onClick={onBackHome}
            className="text-sm font-medium px-3 py-2 rounded"
            style={{
              backgroundColor: "var(--color-mist)",
              color: "var(--color-ink)",
            }}
          >
            Back
          </button>
        )}
      </div>
    </header>
  );
}
