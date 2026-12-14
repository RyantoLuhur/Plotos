/** Return ``value`` only when it is an absolute http(s) URL, else ``undefined``.
 *
 * Guards external `<a href>` sinks against `javascript:`/`data:` stored XSS.
 */
export function safeHttpUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = String(value).trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {
    /* not an absolute URL */
  }
  return undefined;
}
