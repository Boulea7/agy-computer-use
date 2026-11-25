import crypto from "node:crypto";
import { SafetyError } from "./safety.js";

const MUTATING_ACTIONS = new Set([
  "click",
  "clickText",
  "setValue",
  "typeText",
  "pressKey",
  "drag",
  "clickMenu",
  "selectOption",
  "setInputFiles",
  "webmcp.call",
  "ax.click",
  "ax.setValue",
  "ax.typeText",
  "ax.pressKey",
  "locator.click",
  "locator.fill",
  "locator.check",
  "locator.uncheck",
  "setWindowFrame",
  "minimizeWindow",
]);

export interface LoopGuardConfig {
  maxActionsPerExec?: number;
  repeatFailureThreshold?: number;
  stallHashThreshold?: number;
}

export interface LoopGuardStats {
  actionsInLastExec: number;
  maxActionsPerExec: number;
  totalLoopWarnings: number;
  totalStallWarnings: number;
  consecutiveFailures: number;
}

/**
 * Prevents runaway agent loops by capping per-turn action counts and flagging
 * repeated identical failures or consecutive no-op mutations.
 */
export class LoopGuard {
  private readonly maxActionsPerExec: number;
  private readonly repeatFailureThreshold: number;
  private readonly stallHashThreshold: number;

  private actionsInExec = 0;
  private lastFailureKey = "";
  private consecutiveFailures = 0;
  private readonly lastSnapshotHash = new Map<string, string>();
  private readonly stallCount = new Map<string, number>();
  private readonly mutatedTargets = new Set<string>();
  private turnWarnings: string[] = [];
  private totalLoopWarnings = 0;
  private totalStallWarnings = 0;

  constructor(config: LoopGuardConfig = {}) {
    this.maxActionsPerExec = config.maxActionsPerExec ?? 120;
    this.repeatFailureThreshold = config.repeatFailureThreshold ?? 3;
    this.stallHashThreshold = config.stallHashThreshold ?? 3;
  }

  beginExec(): void {
    this.actionsInExec = 0;
    this.turnWarnings = [];
  }

  beforeAction(surface: string, action: string, target?: string): void {
    this.actionsInExec += 1;
    if (this.actionsInExec > this.maxActionsPerExec) {
      this.totalLoopWarnings += 1;
      throw new SafetyError(
        "ACTION_BUDGET_EXCEEDED",
        `LoopGuard halted execution after ${this.maxActionsPerExec} actions in one cua_exec turn (latest: ${surface}.${action}${target ? ` on ${target}` : ""}). Break work into smaller verified steps.`
      );
    }
  }

  afterAction(surface: string, action: string, target: string | undefined, ok: boolean): void {
    const key = `${surface}:${action}:${target ?? ""}`;
    if (!ok) {
      if (this.lastFailureKey === key) {
        this.consecutiveFailures += 1;
      } else {
        this.lastFailureKey = key;
        this.consecutiveFailures = 1;
      }
      if (this.consecutiveFailures >= this.repeatFailureThreshold) {
        this.totalLoopWarnings += 1;
        this.addTurnWarning(
          `Repeated failure (${this.consecutiveFailures}x) calling ${surface}.${action}${target ? `(${target})` : ""}. Re-inspect UI or change approach instead of retrying identically.`
        );
      }
      return;
    }

    this.lastFailureKey = "";
    this.consecutiveFailures = 0;
    if (MUTATING_ACTIONS.has(action)) {
      this.mutatedTargets.add(surface);
    }
  }

  recordSnapshotHash(targetKey: string, snapshotText: string, mutated = false): void {
    // Strip the header line (which holds ephemeral snapshotId values) before hashing structure.
    const idx = snapshotText.indexOf("\n");
    const body = idx >= 0 ? snapshotText.slice(idx + 1) : snapshotText;
    const digest = crypto.createHash("sha256").update(body).digest("hex");
    const surfacePrefix = targetKey.startsWith("window:") ? "desktop" : "chrome";

    const didMutate = mutated || this.mutatedTargets.has(surfacePrefix);
    this.mutatedTargets.delete(surfacePrefix);

    const prev = this.lastSnapshotHash.get(targetKey);
    this.lastSnapshotHash.set(targetKey, digest);

    if (prev && prev === digest && didMutate) {
      const nextStall = (this.stallCount.get(targetKey) ?? 0) + 1;
      this.stallCount.set(targetKey, nextStall);
      if (nextStall >= this.stallHashThreshold) {
        this.totalStallWarnings += 1;
        this.addTurnWarning(
          `UI stall detected on ${targetKey}: ${nextStall} consecutive mutations produced zero AX state change.`
        );
      }
    } else if (prev !== digest) {
      this.stallCount.set(targetKey, 0);
    }
  }

  private addTurnWarning(msg: string): void {
    if (!this.turnWarnings.includes(msg)) {
      this.turnWarnings.push(msg);
    }
  }

  consumeTurnWarnings(): string[] {
    const out = [...this.turnWarnings];
    this.turnWarnings = [];
    return out;
  }

  getStats(): LoopGuardStats {
    return {
      actionsInLastExec: this.actionsInExec,
      maxActionsPerExec: this.maxActionsPerExec,
      totalLoopWarnings: this.totalLoopWarnings,
      totalStallWarnings: this.totalStallWarnings,
      consecutiveFailures: this.consecutiveFailures,
    };
  }

  reset(): void {
    this.actionsInExec = 0;
    this.lastFailureKey = "";
    this.consecutiveFailures = 0;
    this.lastSnapshotHash.clear();
    this.stallCount.clear();
    this.mutatedTargets.clear();
    this.turnWarnings = [];
  }
}
