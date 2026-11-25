import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ImageOutput } from "../types.js";
import { redactSensitiveText } from "./safety.js";

export interface TraceStep {
  id: number;
  ts: string;
  surface: "desktop" | "chrome" | "system";
  action: string;
  target?: string;
  ok: boolean;
  elapsedMs: number;
  detail?: string;
  warning?: string;
  screenshotDataUri?: string;
}

export function getTracesCacheDir(): string {
  const baseCache = process.env.AGY_CUA_CACHE_DIR || path.join(os.homedir(), ".cache", "agy-computer-use");
  return path.join(baseCache, "traces");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function pruneOldTraces(dir: string, maxFiles: number): void {
  if (maxFiles <= 0) return;
  try {
    const files = fs
      .readdirSync(dir)
      .filter((n) => n.endsWith(".html"))
      .map((n) => {
        const full = path.join(dir, n);
        return { full, mtimeMs: fs.statSync(full).mtimeMs };
      });
    if (files.length <= maxFiles) return;
    files.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const old of files.slice(0, files.length - maxFiles)) {
      try {
        fs.unlinkSync(old.full);
      } catch {
        // Ignore concurrent cleanup.
      }
    }
  } catch {
    // Prune error must not fail trace export.
  }
}

/**
 * Records bounded sanitized execution traces with optional JPEG thumbnails
 * and renders standalone offline HTML replay reports.
 */
export class TraceRecorder {
  private readonly steps: TraceStep[] = [];
  private nextId = 1;

  constructor(
    private readonly maxSteps = 150,
    private readonly maxImages = 25
  ) {}

  recordStep(entry: {
    surface: "desktop" | "chrome" | "system";
    action: string;
    target?: string;
    ok: boolean;
    elapsedMs: number;
    detail?: string;
    warning?: string;
    screenshot?: ImageOutput;
  }): TraceStep {
    let screenshotDataUri: string | undefined;
    if (entry.screenshot?.base64 && entry.screenshot.base64.length <= 750_000) {
      const mime = entry.screenshot.mimeType || "image/jpeg";
      screenshotDataUri = `data:${mime};base64,${entry.screenshot.base64}`;
    }

    const step: TraceStep = {
      id: this.nextId++,
      ts: new Date().toISOString(),
      surface: entry.surface,
      action: entry.action,
      target: entry.target ? redactSensitiveText(entry.target).slice(0, 140) : undefined,
      ok: entry.ok,
      elapsedMs: Math.round(entry.elapsedMs),
      detail: entry.detail ? redactSensitiveText(entry.detail).slice(0, 260) : undefined,
      warning: entry.warning ? redactSensitiveText(entry.warning).slice(0, 260) : undefined,
      screenshotDataUri,
    };

    this.steps.push(step);
    while (this.steps.length > this.maxSteps) {
      this.steps.shift();
    }

    // Evict older thumbnails once maxImages are kept so memory stays bounded.
    let imgCount = 0;
    for (let i = this.steps.length - 1; i >= 0; i -= 1) {
      if (this.steps[i].screenshotDataUri) {
        imgCount += 1;
        if (imgCount > this.maxImages) {
          delete this.steps[i].screenshotDataUri;
        }
      }
    }

    return step;
  }

  attachLatestScreenshot(img: ImageOutput): boolean {
    if (!img.base64 || img.base64.length > 750_000 || this.steps.length === 0) return false;
    for (let i = this.steps.length - 1; i >= 0; i -= 1) {
      if (!this.steps[i].screenshotDataUri) {
        const mime = img.mimeType || "image/jpeg";
        this.steps[i].screenshotDataUri = `data:${mime};base64,${img.base64}`;
        break;
      }
    }
    let imgCount = 0;
    for (let i = this.steps.length - 1; i >= 0; i -= 1) {
      if (this.steps[i].screenshotDataUri) {
        imgCount += 1;
        if (imgCount > this.maxImages) {
          delete this.steps[i].screenshotDataUri;
        }
      }
    }
    return true;
  }

  list(limit = 150): TraceStep[] {
    return limit > 0 ? this.steps.slice(-limit) : [...this.steps];
  }

  stats(): { totalSteps: number; errors: number; warnings: number; screenshotsRetained: number } {
    let errors = 0;
    let warnings = 0;
    let screenshotsRetained = 0;
    for (const s of this.steps) {
      if (!s.ok) errors += 1;
      if (s.warning) warnings += 1;
      if (s.screenshotDataUri) screenshotsRetained += 1;
    }
    return {
      totalSteps: this.steps.length,
      errors,
      warnings,
      screenshotsRetained,
    };
  }

  clear(): void {
    this.steps.length = 0;
  }

  exportHtml(customPath?: string): {
    filepath: string;
    steps: number;
    errors: number;
    warnings: number;
    bytes: number;
  } {
    const tracesDir = getTracesCacheDir();
    fs.mkdirSync(tracesDir, { recursive: true, mode: 0o700 });

    let outPath: string;
    if (customPath) {
      const resolved = path.resolve(customPath);
      if (!resolved.endsWith(".html")) {
        throw new Error("Trace export path must end with '.html'.");
      }
      fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
      outPath = resolved;
    } else {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      outPath = path.join(tracesDir, `trace-${stamp}-${crypto.randomBytes(2).toString("hex")}.html`);
    }

    const html = this.renderHtmlDocument();
    fs.writeFileSync(outPath, html, { mode: 0o600, encoding: "utf8" });
    if (!customPath) {
      pruneOldTraces(tracesDir, 20);
    }

    const s = this.stats();
    return {
      filepath: outPath,
      steps: s.totalSteps,
      errors: s.errors,
      warnings: s.warnings,
      bytes: Buffer.byteLength(html, "utf8"),
    };
  }

  private renderHtmlDocument(): string {
    const s = this.stats();
    const maxElapsed = Math.max(10, ...this.steps.map((x) => x.elapsedMs));
    const rowsHtml = this.steps
      .map((step) => {
        const barPct = Math.max(4, Math.min(100, Math.round((step.elapsedMs / maxElapsed) * 100)));
        const statusClass = step.ok ? "ok" : "err";
        const warnAttr = step.warning ? "1" : "0";
        const detailHtml = step.detail
          ? `<div class="detail">${escapeHtml(step.detail)}</div>`
          : "";
        const warningHtml = step.warning
          ? `<div class="warn-box">Warning: ${escapeHtml(step.warning)}</div>`
          : "";
        const imgHtml = step.screenshotDataUri
          ? `<div class="shot"><img src="${escapeHtml(step.screenshotDataUri)}" alt="Step ${step.id} capture" loading="lazy" /></div>`
          : "";
        return `<article class="step" data-surface="${escapeHtml(step.surface)}" data-ok="${step.ok ? "1" : "0"}" data-warn="${warnAttr}">
  <div class="step-head">
    <span class="mono">#${step.id}</span>
    <span class="badge">${escapeHtml(step.surface)}</span>
    <strong>${escapeHtml(step.action)}</strong>
    <span class="target">${escapeHtml(step.target ?? "-")}</span>
    <span class="badge ${statusClass}">${step.ok ? "OK" : "ERR"}</span>
    <span class="mono">${step.elapsedMs}ms</span>
    <span class="ts mono">${escapeHtml(step.ts)}</span>
  </div>
  <div class="bar-track"><div class="bar-fill" style="width:${barPct}%"></div></div>
  ${warningHtml}${detailHtml}${imgHtml}
</article>`;
      })
      .join("\n");

    return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AGY CUA Trace Replay Report</title>
  <style>
    :root { --bg:#0f172a; --card:#1e293b; --fg:#f8fafc; --muted:#94a3b8; --border:rgba(148,163,184,0.22); --accent:#f97316; --ok:#22c55e; --err:#ef4444; --warn:#f59e0b; }
    [data-theme="light"] { --bg:#f8fafc; --card:#ffffff; --fg:#0f172a; --muted:#475569; --border:rgba(15,23,42,0.14); }
    * { box-sizing:border-box; }
    body { margin:0; padding:20px; background:var(--bg); color:var(--fg); font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; font-size:13px; }
    .wrap { max-width:1040px; margin:0 auto; display:flex; flex-direction:column; gap:12px; }
    .top { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px; }
    .kpis { display:flex; gap:8px; flex-wrap:wrap; }
    .kpi { background:var(--card); border:1px solid var(--border); border-radius:8px; padding:6px 10px; font-family:ui-monospace,Menlo,monospace; }
    .controls { display:flex; gap:6px; flex-wrap:wrap; }
    button { border:1px solid var(--border); background:var(--card); color:var(--fg); border-radius:6px; padding:5px 10px; cursor:pointer; font-size:12px; }
    button.active { border-color:var(--accent); }
    .step { background:var(--card); border:1px solid var(--border); border-radius:9px; padding:10px 12px; display:flex; flex-direction:column; gap:6px; }
    .step-head { display:grid; grid-template-columns:44px 72px 150px 1fr 48px 64px 180px; gap:8px; align-items:center; }
    .mono { font-family:ui-monospace,Menlo,monospace; font-size:11px; }
    .ts { color:var(--muted); text-align:right; }
    .target { color:var(--muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .badge { display:inline-block; text-align:center; padding:2px 6px; border-radius:999px; font-size:11px; background:rgba(148,163,184,0.18); font-family:ui-monospace,Menlo,monospace; }
    .badge.ok { color:var(--ok); background:rgba(34,197,94,0.15); }
    .badge.err { color:var(--err); background:rgba(239,68,68,0.16); }
    .bar-track { height:4px; background:rgba(148,163,184,0.15); border-radius:4px; overflow:hidden; }
    .bar-fill { height:100%; background:var(--accent); }
    .detail { font-family:ui-monospace,Menlo,monospace; font-size:11px; color:var(--muted); white-space:pre-wrap; word-break:break-word; }
    .warn-box { padding:6px 8px; border-radius:6px; background:rgba(245,158,11,0.15); color:var(--warn); font-size:12px; }
    .shot img { max-width:100%; max-height:360px; border-radius:6px; border:1px solid var(--border); cursor:zoom-in; }
    .shot.expanded img { max-height:none; cursor:zoom-out; }
    .hidden { display:none !important; }
  </style>
</head>
<body>
  <main class="wrap">
    <div class="top">
      <div>
        <h1 style="margin:0;font-size:18px;">AGY CUA Trace Replay Report</h1>
        <span class="mono" style="color:var(--muted)">Generated at ${escapeHtml(new Date().toISOString())}</span>
      </div>
      <div class="controls">
        <button data-filter="all" class="active">All (${s.totalSteps})</button>
        <button data-filter="desktop">Desktop</button>
        <button data-filter="chrome">Chrome</button>
        <button data-filter="errors">Errors (${s.errors})</button>
        <button data-filter="warnings">Warnings (${s.warnings})</button>
        <button id="theme-toggle" type="button">Light / Dark</button>
      </div>
    </div>
    <div class="kpis">
      <div class="kpi">Steps: ${s.totalSteps}</div>
      <div class="kpi">Errors: ${s.errors}</div>
      <div class="kpi">Warnings: ${s.warnings}</div>
      <div class="kpi">Thumbnails: ${s.screenshotsRetained}</div>
    </div>
    <section id="timeline">${rowsHtml || "<p>No recorded steps in this session.</p>"}</section>
  </main>
  <script>
    const buttons = Array.from(document.querySelectorAll("button[data-filter]"));
    const cards = Array.from(document.querySelectorAll("article.step"));
    for (const btn of buttons) {
      btn.addEventListener("click", () => {
        for (const b of buttons) b.classList.remove("active");
        btn.classList.add("active");
        const mode = btn.dataset.filter;
        for (const c of cards) {
          let show = true;
          if (mode === "desktop" || mode === "chrome") show = c.dataset.surface === mode;
          else if (mode === "errors") show = c.dataset.ok === "0";
          else if (mode === "warnings") show = c.dataset.warn === "1";
          c.classList.toggle("hidden", !show);
        }
      });
    }
    document.getElementById("theme-toggle").addEventListener("click", () => {
      const root = document.documentElement;
      root.setAttribute("data-theme", root.getAttribute("data-theme") === "light" ? "dark" : "light");
    });
    for (const img of document.querySelectorAll(".shot img")) {
      img.addEventListener("click", () => img.parentElement.classList.toggle("expanded"));
    }
  </script>
</body>
</html>`;
  }
}
