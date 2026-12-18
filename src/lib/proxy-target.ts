/**
 * Resolve a proxy request path against the configured upstream base and
 * confirm the result stays on that upstream's origin.
 *
 * WHATWG URL parsing treats a path starting with "//" as protocol-relative
 * and replaces the base host; backslash and dot-segment variants can reach a
 * foreign host the same way. Without this check an authenticated request
 * could make the BFF call an arbitrary host while forwarding the admin bearer
 * token. Returns null when the path is not a safe same-origin path.
 */
export function resolveProxyTargetUrl(path: string, baseTarget: string): URL | null {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    return null;
  }

  let base: URL;
  let resolved: URL;
  try {
    base = new URL(baseTarget);
    resolved = new URL(path, base);
  } catch {
    return null;
  }

  if (resolved.origin !== base.origin) return null;
  // Encoded dot-segments can normalize into a leading "//" while staying on
  // the base origin; never forward paths that look protocol-relative.
  if (resolved.pathname.startsWith("//")) return null;

  return resolved;
}
