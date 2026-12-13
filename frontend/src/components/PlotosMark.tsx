/**
 * Inline SVG brand mark (OPT-026).
 *
 * Replaces the 30 KB PNG with the same radar glyph used by the favicon, so the
 * logo stays crisp at any size and adds no image request.
 */
export function PlotosMark({ className = "" }: { className?: string }) {
  return (
    <svg
      className={className}
      width={30}
      height={27}
      viewBox="0 0 32 32"
      role="img"
      aria-label="Plotos"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round">
        <path d="M8 26A13 13 0 1 1 27 9M10 22A9 9 0 1 1 24 12M13 19A5 5 0 1 1 20 15M16 16 28 4" />
      </g>
      <circle cx="16" cy="16" r="2" fill="currentColor" />
    </svg>
  );
}
