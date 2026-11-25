import { redactSensitiveText } from "./safety.js";

export type AuditSurface = "desktop" | "chrome" | "system";

export interface ActionAuditEntry {
  id: number;
  ts: string;
  surface: AuditSurface;
  action: string;
  target?: string;
  ok: boolean;
  elapsedMs: number;
  detail?: string;
}

export class ActionLog {
  private readonly entries: ActionAuditEntry[] = [];
  private nextId = 1;

  constructor(private readonly maxEntries = 200) {}

  record(entry: Omit<ActionAuditEntry, "id" | "ts">): ActionAuditEntry {
    const saved: ActionAuditEntry = {
      id: this.nextId++,
      ts: new Date().toISOString(),
      surface: entry.surface,
      action: entry.action,
      target: entry.target ? redactSensitiveText(entry.target).slice(0, 140) : undefined,
      ok: entry.ok,
      elapsedMs: Math.round(entry.elapsedMs),
      detail: entry.detail ? redactSensitiveText(entry.detail).slice(0, 200) : undefined,
    };
    this.entries.push(saved);
    while (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }
    return saved;
  }

  list(opts: { surface?: AuditSurface; limit?: number } = {}): ActionAuditEntry[] {
    let items = this.entries;
    if (opts.surface) {
      items = items.filter((e) => e.surface === opts.surface);
    }
    const limit = opts.limit ?? 30;
    if (limit > 0) {
      return items.slice(-limit);
    }
    return [...items];
  }

  stats(): { total: number; errors: number; avgElapsedMs: number } {
    if (this.entries.length === 0) {
      return { total: 0, errors: 0, avgElapsedMs: 0 };
    }
    let errors = 0;
    let sum = 0;
    for (const e of this.entries) {
      if (!e.ok) errors += 1;
      sum += e.elapsedMs;
    }
    return {
      total: this.entries.length,
      errors,
      avgElapsedMs: Math.round(sum / this.entries.length),
    };
  }

  clear(): void {
    this.entries.length = 0;
  }
}
