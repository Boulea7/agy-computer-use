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
}

interface CachedPolicy {
  mtimeMs: number;
  allow: Set<string>;
  deny: Set<string>;
}

let cachedPolicy: { path: string; data: CachedPolicy } | null = null;

export function getAppPolicyFilePath(): string {
  return path.join(getConfigDir(), "policy.json");
}

function loadPolicySets(): { allow: Set<string>; deny: Set<string> } {
  const filePath = getAppPolicyFilePath();
  if (!fs.existsSync(filePath)) {
    return { allow: new Set(), deny: new Set() };
  }

  try {
    const st = fs.statSync(filePath);
    if (cachedPolicy && cachedPolicy.path === filePath && cachedPolicy.data.mtimeMs === st.mtimeMs) {
      return { allow: cachedPolicy.data.allow, deny: cachedPolicy.data.deny };
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as AppPolicyFile;
    const allow = new Set((parsed.allowApps ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean));
    const deny = new Set((parsed.denyApps ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean));
    cachedPolicy = { path: filePath, data: { mtimeMs: st.mtimeMs, allow, deny } };
    return { allow, deny };
  } catch {
    return { allow: new Set(), deny: new Set() };
  }
}

export function checkAppAccess(target: {
  bundleId?: string | null;
  ownerName?: string | null;
}): { allowed: boolean; reason?: string } {
  const bundleLower = target.bundleId?.trim().toLowerCase() ?? "";
  const nameLower = target.ownerName?.trim().toLowerCase() ?? "";
  const { allow, deny } = loadPolicySets();

  if ((bundleLower && allow.has(bundleLower)) || (nameLower && allow.has(nameLower))) {
    return { allowed: true };
  }

  if (
    (bundleLower && (DEFAULT_DENY_BUNDLE_IDS.has(bundleLower) || deny.has(bundleLower))) ||
    (nameLower && (DEFAULT_DENY_APP_NAMES.has(nameLower) || deny.has(nameLower)))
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
