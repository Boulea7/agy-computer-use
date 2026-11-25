import fs from "node:fs";
import path from "node:path";
import { getConfigDir } from "./ipc-control.js";
import { SafetyError } from "./safety.js";

const DEFAULT_DENY_BUNDLE_IDS = new Set([
  "com.1password.1password",
  "com.agilebits.onepassword7",
  "com.apple.passwords",
  "com.apple.keychainaccess",
  "com.bitwarden.desktop",
  "org.keepassxc.keepassxc",
]);

const DEFAULT_DENY_APP_NAMES = new Set([
  "1password",
  "keychain access",
  "passwords",
  "密码",
  "bitwarden",
  "keepassxc",
]);

export interface AppPolicyFile {
  allowApps?: string[];
  denyApps?: string[];
  allowDomains?: string[];
  denyDomains?: string[];
  readOnlyDomains?: string[];
}

interface NormalizedPolicyData {
  mtimeMs: number;
  allowApps: Set<string>;
  denyApps: Set<string>;
  allowDomains: string[];
  denyDomains: string[];
  readOnlyDomains: string[];
}

const EMPTY_POLICY: NormalizedPolicyData = {
  mtimeMs: -1,
  allowApps: new Set(),
  denyApps: new Set(),
  allowDomains: [],
  denyDomains: [],
  readOnlyDomains: [],
};

let cachedPolicy: { path: string; data: NormalizedPolicyData } | null = null;

export function getAppPolicyFilePath(): string {
  return path.join(getConfigDir(), "policy.json");
}

function normalizeList(items?: string[]): string[] {
  return (items ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean);
}

function loadPolicyData(): NormalizedPolicyData {
  const filePath = getAppPolicyFilePath();
  if (!fs.existsSync(filePath)) {
    return EMPTY_POLICY;
  }

  try {
    const st = fs.statSync(filePath);
    if (cachedPolicy && cachedPolicy.path === filePath && cachedPolicy.data.mtimeMs === st.mtimeMs) {
      return cachedPolicy.data;
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as AppPolicyFile;
    const data: NormalizedPolicyData = {
      mtimeMs: st.mtimeMs,
      allowApps: new Set(normalizeList(parsed.allowApps)),
      denyApps: new Set(normalizeList(parsed.denyApps)),
      allowDomains: normalizeList(parsed.allowDomains),
      denyDomains: normalizeList(parsed.denyDomains),
      readOnlyDomains: normalizeList(parsed.readOnlyDomains),
    };
    cachedPolicy = { path: filePath, data };
    return data;
  } catch {
    return EMPTY_POLICY;
  }
}

export function checkAppAccess(target: {
  bundleId?: string | null;
  ownerName?: string | null;
}): { allowed: boolean; reason?: string } {
  const bundleLower = target.bundleId?.trim().toLowerCase() ?? "";
  const nameLower = target.ownerName?.trim().toLowerCase() ?? "";
  const policy = loadPolicyData();

  if ((bundleLower && policy.allowApps.has(bundleLower)) || (nameLower && policy.allowApps.has(nameLower))) {
    return { allowed: true };
  }

  if (
    (bundleLower && (DEFAULT_DENY_BUNDLE_IDS.has(bundleLower) || policy.denyApps.has(bundleLower))) ||
    (nameLower && (DEFAULT_DENY_APP_NAMES.has(nameLower) || policy.denyApps.has(nameLower)))
  ) {
    const label = target.ownerName || target.bundleId || "unknown app";
    return {
      allowed: false,
      reason: `Automation for sensitive app '${label}' is blocked by default safety policy. To override explicitly, add its bundleId or name to allowApps in ${getAppPolicyFilePath()}.`,
    };
  }

  return { allowed: true };
}

export function assertAppAllowed(target: { bundleId?: string | null; ownerName?: string | null }): void {
  const res = checkAppAccess(target);
  if (!res.allowed) {
    throw new SafetyError("SENSITIVE_APP_BLOCKED", res.reason ?? "Sensitive application blocked.");
  }
}

function matchesDomainPattern(host: string, pattern: string): boolean {
  const cleanHost = host.trim().toLowerCase().replace(/\.$/, "");
  const cleanPattern = pattern.trim().toLowerCase().split(":")[0].replace(/\.$/, "");
  if (!cleanHost || !cleanPattern) return false;
  if (cleanPattern === "*") return true;
  if (cleanPattern.startsWith("*.")) {
    const base = cleanPattern.slice(2);
    return cleanHost === base || cleanHost.endsWith(`.${base}`);
  }
  return cleanHost === cleanPattern;
}

export function checkDomainAccess(
  rawUrl: string | undefined,
  mode: "read" | "write" = "read"
): { allowed: boolean; code?: "DOMAIN_BLOCKED" | "DOMAIN_READ_ONLY"; reason?: string } {
  if (!rawUrl || rawUrl === "about:blank") {
    return { allowed: true };
  }

  let host = "";
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "file:") {
      return { allowed: true };
    }
    host = parsed.hostname.toLowerCase();
  } catch {
    return { allowed: true };
  }

  if (!host) {
    return { allowed: true };
  }

  const policy = loadPolicyData();
  if (policy.allowDomains.some((pat) => matchesDomainPattern(host, pat))) {
    return { allowed: true };
  }
  if (policy.denyDomains.some((pat) => matchesDomainPattern(host, pat))) {
    return {
      allowed: false,
      code: "DOMAIN_BLOCKED",
      reason: `Navigation/access to '${host}' is blocked by denyDomains in ${getAppPolicyFilePath()}.`,
    };
  }
  if (mode === "write" && policy.readOnlyDomains.some((pat) => matchesDomainPattern(host, pat))) {
    return {
      allowed: false,
      code: "DOMAIN_READ_ONLY",
      reason: `Mutating actions on '${host}' are blocked because it matches readOnlyDomains in ${getAppPolicyFilePath()}.`,
    };
  }

  return { allowed: true };
}

export function assertDomainAccess(rawUrl: string | undefined, mode: "read" | "write" = "read"): void {
  const res = checkDomainAccess(rawUrl, mode);
  if (!res.allowed) {
    throw new SafetyError(res.code ?? "DOMAIN_BLOCKED", res.reason ?? "Domain blocked by policy.");
  }
}

export function getPolicySummary(): {
  policyPath: string;
  policyFileExists: boolean;
  defaultBlockedAppCount: number;
  allowApps: number;
  denyApps: number;
  allowDomains: number;
  denyDomains: number;
  readOnlyDomains: number;
} {
  const policyPath = getAppPolicyFilePath();
  const exists = fs.existsSync(policyPath);
  const policy = loadPolicyData();
  return {
    policyPath,
    policyFileExists: exists,
    defaultBlockedAppCount: DEFAULT_DENY_BUNDLE_IDS.size,
    allowApps: policy.allowApps.size,
    denyApps: policy.denyApps.size,
    allowDomains: policy.allowDomains.length,
    denyDomains: policy.denyDomains.length,
    readOnlyDomains: policy.readOnlyDomains.length,
  };
}
