---
name: agy-computer-use
description: High-speed macOS desktop & real Chrome automation via persistent JS REPL (`cua_exec`), AX tree incremental diffs, ScreenCaptureKit Set-of-Mark (`annotate`), and high-DPI `zoom()`. Use when automating native macOS applications or real Chrome tabs via the `agy_cua` MCP server.
---

# AGY Computer Use

Operate native macOS desktop apps (`desktop.*`) and real logged-in Google Chrome tabs (`chrome.*`) through the `agy_cua` MCP server's persistent JavaScript REPL.

## Core Principles

1. **Batch inside one `cua_exec` call**: Variables (`const`, `let`, `function`) persist across turns. Chain `inspect -> act -> wait -> diff` in a single script instead of emitting one tool call per click.
2. **AX Diff First, Pixels When Needed**: Start with `desktop.getWindowState({ windowId })` or `tab.ax.snapshot()`. Subsequent calls automatically return compact incremental diffs unless `disableDiff: true` is passed.
3. **SoM + Zoom for Precision**: When AX elements are missing (canvas, Electron custom controls, dense toolbars), pass `annotate: true` to `desktop.getWindowState` / `desktop.screenshot` for `e1..eN` bounding boxes, or use `desktop.zoom({ windowId, x, y, width, height })` / `tab.zoom({ x, y, width, height })`.
4. **Fail-Closed Chrome Tab Claiming**: Always pick the exact tab object returned by `await chrome.user.openTabs()` and pass it to `await chrome.user.claimTab(tabObj)`. Never fabricate or guess numeric tab IDs.

## macOS Desktop Workflow (`desktop.*`)

```js
// 1. Discover apps & windows
const apps = await desktop.listApps();
const targetWin = apps.flatMap((a) => a.windows)[0];

// 2. Capture initial AX tree (incremental diff on future calls)
const state = await desktop.getWindowState({
  windowId: targetWin.id,
  includeText: true,
  includeScreenshot: false,
});
emitText(state.axText);
```

```js
// 3. Batch actions using eN refs + refresh diff
await desktop.click({ windowId: targetWin.id, ref: "e5" });
await desktop.typeText({ windowId: targetWin.id, ref: "e6", text: "Hello macOS" });
await desktop.pressKey({ windowId: targetWin.id, key: "Return" });
await sleep(300);
const next = await desktop.getWindowState({ windowId: targetWin.id });
emitText(next.axText);
```

## Real Chrome Workflow (`chrome.*`)

```js
// 1. Check backend & list open tabs
const status = await chrome.status();
const open = await chrome.user.openTabs();
const match = open.find((t) => t.url.includes("example.com"));
const tab = match ? await chrome.user.claimTab(match) : await chrome.tabs.new("https://example.com");

// 2. Read compact AX tree and act
const snap = await tab.ax.snapshot();
emitText(snap.text);
```

```js
// 3. Batch web actions + verify diff + check console logs
await tab.ax.click("e4");
await tab.ax.setValue("e7", "search query");
await tab.ax.pressKey("e7", "Return");
await sleep(500);
const after = await tab.ax.snapshot();
const logs = await tab.logs();
emitText({ ax: after.text, errorLogs: logs.filter((l) => l.level === "error") });
```

## Safety & End-of-Turn

- **Never** bypass CAPTCHAs, anti-bot walls, 2FA prompts, or payment checkouts. Stop and ask the user to complete them directly.
- Call `cua_end_turn` (or let the `Stop` hook run) when finished so Chrome extension badges and transient locks clear cleanly.
- For long visual workflows (>4 screenshot-heavy steps), delegate to the `cua-operator` subagent to keep the main conversation context lean.
