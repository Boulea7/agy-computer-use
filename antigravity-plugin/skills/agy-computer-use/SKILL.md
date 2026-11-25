---
name: agy-computer-use
description: High-speed macOS desktop & real Chrome automation via persistent JS REPL (`cua_exec`), AX tree incremental diffs, ScreenCaptureKit Set-of-Mark (`annotate`), and high-DPI `zoom()`. Use when automating native macOS applications or real Chrome tabs via the `agy_cua` MCP server.
---

# AGY Computer Use (v0.3)

Operate native macOS desktop apps (`desktop.*`) and real logged-in Google Chrome tabs (`chrome.*`) through the `agy_cua` MCP server's persistent JavaScript REPL.

## Core Principles

1. **Batch inside one `cua_exec` call**: Variables (`const`, `let`, `function`) persist across turns. Chain `inspect -> act -> wait -> diff` in a single script instead of emitting one tool call per click.
2. **AX Diff First, Locators for Repeated/Shadow DOM, Pixels When Needed**:
   - Start with `desktop.getWindowState({ windowId })` or `tab.ax.snapshot()` / `tab.ax.write()`. Subsequent calls automatically return compact incremental diffs unless `disableDiff: true` is passed.
   - Use `desktop.listMenus()` / `desktop.clickMenu({ path })` for macOS menu bar commands, and `desktop.pressKey({ ..., background: true })` for background `postToPid` shortcuts when supported by the target app.
   - For structured web pages, Shadow DOM controls, or form filling, use Playwright-style locators (`tab.getByRole`, `tab.getByLabel`, `tab.getByText`, `tab.locator`) and `tab.waitFor(...)`.
   - For reading/research pages, prefer `await tab.content()` (concise Markdown) over full AX snapshots.
3. **SoM + Zoom for Precision**: When AX elements are missing (canvas, custom controls, dense toolbars), pass `annotate: true` to `desktop.getWindowState` / `desktop.screenshot` / `tab.screenshot({ annotate: true })`, or use `desktop.zoom(...)` / `tab.zoom(...)` / `locator.screenshot()`.
4. **Enterprise Web Controls**: Use `tab.setInputFiles(refOrSelector, files)` for file inputs (sensitive credential/OS dirs are blocked), `tab.frames()` + `tab.evalInFrame()` for nested iframes, `tab.network()` for sanitized request diagnostics, `tab.drag()` for pointer dragging, and `tab.getDialog()` / `tab.handleDialog()` for alerts/confirms.
5. **Fail-Closed Chrome Tab Claiming**: Always pick the exact tab object returned by `await chrome.user.openTabs()` and pass it to `await chrome.user.claimTab(tabObj)`. Never fabricate or guess numeric tab IDs.
6. **HUD & `Esc` Emergency Stop**: Call `await desktop.showHud()` before long multi-step desktop control sequences so the user sees a floating status pill and can abort anytime with `Esc`; `Stop` hooks call `hideHud()` automatically.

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
// 3. Batch actions using eN refs + waitFor + refresh diff
await desktop.showHud("AGY automating " + targetWin.ownerName + " · Esc to stop");
await desktop.click({ windowId: targetWin.id, ref: "e5" });
await desktop.typeText({ windowId: targetWin.id, ref: "e6", text: "Hello macOS" });
await desktop.pressKey({ windowId: targetWin.id, key: "Return" });
await desktop.waitFor({ windowId: targetWin.id, query: "Done", timeoutMs: 5000 });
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

// 2. Read compact AX tree or Markdown content
const snap = await tab.ax.write("state");
emitText(snap.text);
```

```js
// 3. Use locators + smart waiting + dialog handling + logs
await tab.getByLabel("Task Name").fill("Ship v0.2");
await tab.getByRole("button", { name: "Add Task" }).click();
await tab.waitFor({ text: "Ship v0.2" });

// Handle JS alert/confirm/prompt dialogs if opened
const dlg = await tab.getDialog();
if (dlg) await tab.handleDialog({ accept: true });

const after = await tab.ax.write("state");
const logs = await tab.logs();
emitText({ ax: after.text, errorLogs: logs.filter((l) => l.level === "error") });
```

## Pairing & Safety

- For zero-copy Chrome auto-pairing, run `npm run pair:chrome -- --extension-id <id>` once, or click **Auto-Pair** in the AGY Chrome Bridge popup.
- **Never** bypass CAPTCHAs, anti-bot walls, 2FA prompts, or payment checkouts. Stop and ask the user to complete them directly.
- Call `cua_end_turn` (or let the `Stop` hook run) when finished so Chrome extension badges and the desktop HUD clear cleanly.
- For long visual workflows (>4 screenshot-heavy steps), delegate to the `cua-operator` subagent to keep the main conversation context lean.
