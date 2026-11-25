import fs from "node:fs";
import path from "node:path";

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

const SENSITIVE_UPLOAD_SEGMENTS = [
  "/.ssh/",
  "/.aws/",
  "/.gnupg/",
  "/.config/agy-computer-use/",
  "/.codex/",
  "/.claude/",
  "/.gemini/",
];

const SENSITIVE_UPLOAD_PREFIXES = [
  "/System/",
  "/Library/",
  "/etc/",
  "/private/etc/",
  "/private/var/db/",
];

const SENSITIVE_QUERY_KEYS = new Set([
  "token",
  "access_token",
  "refresh_token",
  "id_token",
  "auth",
  "key",
  "api_key",
  "apikey",
  "secret",
  "password",
  "passwd",
  "code",
  "sig",
  "signature",
]);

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

export function redactUrlSecrets(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, "[REDACTED]");
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function validateUploadFilePaths(
  filePaths: string[]
): { ok: true; resolvedPaths: string[] } | { ok: false; reason: string } {
  if (!Array.isArray(filePaths) || filePaths.length === 0) {
    return { ok: false, reason: "At least one file path is required for upload." };
  }

  const resolvedPaths: string[] = [];
  for (const rawPath of filePaths) {
    if (typeof rawPath !== "string" || !rawPath.trim()) {
      return { ok: false, reason: "Upload file path must be a non-empty string." };
    }
    let realPath: string;
    try {
      realPath = fs.realpathSync(path.resolve(rawPath));
    } catch {
      return { ok: false, reason: `Upload file does not exist or is unreadable: ${rawPath}` };
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(realPath);
    } catch {
      return { ok: false, reason: `Cannot stat upload file: ${rawPath}` };
    }
    if (!stat.isFile()) {
      return { ok: false, reason: `Upload target must be a regular file: ${rawPath}` };
    }

    const normalizedRaw = path.resolve(rawPath);
    for (const target of [normalizedRaw, realPath]) {
      const withSlash = `${target}/`;
      if (
        SENSITIVE_UPLOAD_SEGMENTS.some((seg) => withSlash.includes(seg)) ||
        SENSITIVE_UPLOAD_PREFIXES.some((prefix) => target.startsWith(prefix))
      ) {
        return {
          ok: false,
          reason: `Uploading files from protected credential or OS directory is blocked: ${rawPath}`,
        };
      }
    }

    resolvedPaths.push(realPath);
  }

  return { ok: true, resolvedPaths };
}

export function assertSafeUploadFilePaths(filePaths: string[]): string[] {
  const res = validateUploadFilePaths(filePaths);
  if (!res.ok) {
    throw new SafetyError("BLOCKED_UPLOAD_PATH", res.reason);
  }
  return res.resolvedPaths;
}
