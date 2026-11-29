export { ActionLog, type ActionAuditEntry, type AuditSurface } from "./action-log.js";
export {
  assertAppAllowed,
  assertDomainAccess,
  checkAppAccess,
  checkDomainAccess,
  getAppPolicyFilePath,
  getPolicySummary,
  type AppPolicyFile,
} from "./app-policy.js";
export {
  AXDiffStore,
  normalizeCDPAXTree,
  normalizeMacOSAXTree,
  pruneAXTree,
  type CDPAXNode,
  type CDPAXProperty,
  type CDPAXValue,
} from "./ax-diff.js";
export {
  getDocTopic,
  listDocTopics,
  REPL_OVERVIEW_TEXT,
} from "./docs-catalog.js";
export { guardUntrustedText, scanUntrustedContent } from "./injection-guard.js";
export {
  getConfigDir,
  getControlSocketPath,
  getSocketsDir,
  IpcControlServer,
  pruneStaleControlSockets,
} from "./ipc-control.js";
export { LoopGuard, type LoopGuardConfig, type LoopGuardStats } from "./loop-guard.js";
export { PersistentRepl, transformReplCode, type ReplBuiltins } from "./repl.js";
export {
  assertSafeBrowserUrl,
  assertSafeUploadFilePaths,
  redactSensitiveText,
  redactUrlSecrets,
  SafetyError,
  validateBrowserUrl,
  validateUploadFilePaths,
} from "./safety.js";
export { getScreenshotsCacheDir, persistScreenshot } from "./screenshots.js";
export { getTracesCacheDir, TraceRecorder, type TraceStep } from "./trace-recorder.js";
