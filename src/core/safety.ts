export class SafetyError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "SafetyError";
    this.code = code;
  }
}

const BLOCKED_SCHEMES = new Set([
  "chrome:",
  "chrome-extension:",
  "chrome-search:",
  "devtools:",
  "edge:",
  "brave:",
  "opera:",
  "vivaldi:",
  "about:",
  "view-source:",
  "javascript:",
  "data:",
]);

const SENSITIVE_SYSTEM_PATHS = [
  "file:///system",
  "file:///library",
  "file:///private",
  "file:///etc",
];

export function validateBrowserUrl(rawUrl: string): { ok: boolean; reason?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: "Empty URL is not allowed." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: `Invalid URL syntax: ${trimmed}` };
  }

  const proto = parsed.protocol.toLowerCase();
  if (BLOCKED_SCHEMES.has(proto)) {
    return {
      ok: false,
      reason: `URL scheme '${proto}' is blocked for safety (browser internal / script schemes cannot be automated).`,
    };
  }

  const lowerHref = parsed.href.toLowerCase();
  if (proto === "file:" && SENSITIVE_SYSTEM_PATHS.some((p) => lowerHref.startsWith(p))) {
    return {
      ok: false,
      reason: `Local file access to protected OS path '${parsed.pathname}' is blocked.`,
    };
  }

  return { ok: true };
}

export function assertSafeBrowserUrl(rawUrl: string): void {
  const res = validateBrowserUrl(rawUrl);
  if (!res.ok) {
    throw new SafetyError("BLOCKED_URL", res.reason ?? "Blocked URL");
  }
}

export function redactSensitiveText(input: string): string {
  return input
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, "$1[REDACTED]")
    .replace(/(token["':=\s]+)[A-Za-z0-9\-._~+/]{16,}/gi, "$1[REDACTED]")
    .replace(/(cookie["':=\s]+)[^\n;]{12,}/gi, "$1[REDACTED]");
}
