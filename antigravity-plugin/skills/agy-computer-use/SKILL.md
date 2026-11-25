---
name: agy-computer-use
description: High-speed macOS desktop & real Chrome automation via persistent JS REPL (`cua_exec`), AX tree incremental diffs, Apple Vision OCR (`ocr`/`clickText`), ScreenCaptureKit Set-of-Mark (`annotate`), high-DPI `zoom()`, and AntiGravity Control Deck MCP App. Use when automating native macOS applications or real Chrome tabs via the `agy_cua` MCP server.
---

# AGY Computer Use (v0.6)

Operate native macOS desktop apps (`desktop.*`) and real logged-in Google Chrome tabs (`chrome.*`) through the `agy_cua` MCP server's persistent JavaScript REPL.

## Core Principles

1. **Batch inside one `cua_exec` call**: Variables (`const`, `let`, `function`) persist across turns. Chain `inspect -> act -> wait -> diff` in a single script instead of emitting one tool call per click.
2. **AX Diff First, Vision OCR & Locators Next, Pixels When Needed**:
   - Start with `desktop.getWindowState({ windowId })` or `tab.ax.snapshot()` / `tab.ax.write()`. Subsequent calls return compact incremental diffs with stable `eN` refs unless `disableDiff: true` is passed.
   - When native AX trees lack canvas/Qt/Game/image labels, use local Apple Vision OCR (`desktop.ocr({ windowId, level: "fast" | "accurate" })` or `desktop.clickText({ windowId, text })`) without uploading full-screen screenshots.
   - Use `desktop.listDisplays()`, `desktop.setWindowFrame()`, `desktop.minimizeWindow()`, `desktop.listMenus()`, `desktop.clickMenu({ path })`, and `desktop.pressKey({ ..., background: true })` for multi-display and menu-bar workflows.
   - For structured web pages, Shadow DOM controls, `<select>` dropdowns, or repeated items, use Playwright-style locators (`tab.getByRole`, `tab.getByLabel`, `tab.getByText`, `tab.locator`), `tab.selectOption(refOrSelector, valueOrLabel)`, and `tab.waitFor(...)`. Note that `tab.ax.click(ref)` automatically performs one self-healing re-snapshot when a cached DOM node was replaced with an identical role+name.
   - For reading/research and data extraction, prefer `await tab.content()` (concise Markdown) or `await tab.extract()` (structured headings, tables, forms, fields, links), and check `await tab.webmcp().discover()` when a site exposes `navigator.modelContext` tools.
3. **SoM + Zoom + Visual Feedback**: Pass `annotate: true` to `desktop.getWindowState` / `desktop.screenshot` / `tab.screenshot({ annotate: true })`, or use `desktop.zoom(...)` / `tab.zoom(...)` / `locator.screenshot()`. HUD clicks emit a brief visual click ripple (`ripple: true`).
4. **Enterprise Web Controls**: Use `tab.setInputFiles(refOrSelector, files)` for file inputs (sensitive credential/OS dirs are blocked), `tab.frames()` + `tab.evalInFrame()` for nested iframes, `tab.network()` for sanitized request diagnostics, `tab.drag()` for pointer dragging, and `tab.getDialog()` / `tab.handleDialog()` for alerts/confirms.
5. **Fail-Closed Chrome Tab Claiming**: Always pick the exact tab object returned by `await chrome.user.openTabs()` and pass it to `await chrome.user.claimTab(tabObj)`. Never fabricate or guess numeric tab IDs.
6. **HUD, `Esc` Abort, Human Takeover Guard & Sensitive-App Policy**:
   - Call `await desktop.showHud()` before long desktop automation sequences; if the user presses `Esc` (`USER_ABORTED`) or moves the mouse manually (`USER_INTERRUPTED` when `guardTakeover` is enabled via `desktop.setGuardTakeover(true)`), pause immediately and hand control back to the user.
   - Password managers (1Password, Apple Passwords, Keychain Access, Bitwarden, KeePassXC) are blocked fail-closed unless explicitly overridden in `~/.config/agy-computer-use/policy.json`.
   - Call `cua_status` to inspect live permissions, displays, Chrome relay tabs, and the `ActionLog` audit timeline (renders inline/side-pane in AntiGravity via the `ui://agy-cua/control-deck.html` Control Deck MCP App), or inspect `desktop.history()` / `chrome.history()` inside the REPL.

## macOS Desktop Workflow (`desktop.*`)

```js
// 1. Discover displays, apps & windows
const displays = await desktop.listDisplays();
const apps = await desktop.listApps();
const targetWin = apps.flatMap((a) => a.windows)[0];

// 2. Capture initial AX tree (incremental diff on future calls)
const state = await desktop.getWindowState({
  windowId: targetWin.id,
  includeText: true,
  includeScreenshot: false,
});
emitText({ displays, ax: state.axText });
```

```js
// 3. Batch actions using eN refs, Vision OCR fallback, waitFor & diff
await desktop.showHud("AGY automating " + targetWin.ownerName + " · Esc to stop");
await desktop.setGuardTakeover(true);
await desktop.click({ windowId: targetWin.id, ref: "e5" });
await desktop.typeText({ windowId: targetWin.id, ref: "e6", text: "Hello macOS" });
// Or when AX label is unavailable: await desktop.clickText({ windowId: targetWin.id, text: "Submit" });
await desktop.waitFor({ windowId: targetWin.id, query: "Done", timeoutMs: 5000 });
const next = await desktop.getWindowState({ windowId: targetWin.id });
emitText({ diff: next.axText, audit: desktop.history(10) });
```

## Real Chrome Workflow (`chrome.*`)

```js
// 1. Check backend & list open tabs
const status = await chrome.status();
const open = await chrome.user.openTabs();
const match = open.find((t) => t.url.includes("example.com"));
const tab = match ? await chrome.user.claimTab(match) : await chrome.tabs.new("https://example.com");

// 2. Read compact AX tree, structured tables/forms, or WebMCP tools
const snap = await tab.ax.write("state");
const data = await tab.extract();
const wmcp = await tab.webmcp().discover();
emitText({ ax: snap.text, tables: data.tables, webmcp: wmcp.tools });
```

```js
// 3. Use locators + selectOption + smart waiting + dialog handling + logs
await tab.getByLabel("Task Name").fill("Ship v0.6");
await tab.selectOption("#env-select", "Production");
await tab.getByRole("button", { name: "Add Task" }).click();
await tab.waitFor({ text: "Ship v0.6" });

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
