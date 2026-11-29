# Usage Examples (`cua_exec` Cookbook)

Every example below runs inside the persistent `cua_exec` REPL. Top-level `const`/`let`/`function` declarations persist across turns.

---

## 1. Inspect & Control a Native macOS App + Menu Bar

```js
// Step 1: Discover open windows & inspect AX tree
await desktop.showHud("AGY inspecting Calculator · Press Esc to stop");
await desktop.launchApp("Calculator");
await sleep(400);

const apps = await desktop.listApps();
const calcWin = apps.find((a) => a.name.includes("Calculator"))?.windows[0];
const state = await desktop.getWindowState({ windowId: calcWin.id, includeText: true });
emitText(state.axText);

const menus = await desktop.listMenus({ windowId: calcWin.id, maxDepth: 2 });
emitText({ topMenus: menus.menus.map((m) => m.title) });
```

```js
// Step 2: Reuse `calcWin` from Turn 1, click menu or buttons, and verify AX diff
await desktop.clickMenu({ windowId: calcWin.id, path: ["View", "Scientific"] });
await sleep(200);
const next = await desktop.getWindowState({ windowId: calcWin.id });
emitText(next.axText); // Incremental diff only!
await desktop.hideHud();
```

---

## 2. Background Keystroke via `postToPid`

```js
const wins = await desktop.listWindows();
const target = wins.find((w) => w.ownerName === "Notes");
await desktop.pressKey({ windowId: target.id, key: "super+n", background: true });
```

---

## 3. Claim an Already Logged-In Chrome Tab (Fail-Closed)

```js
const open = await chrome.user.openTabs();
const match = open.find((t) => t.url.includes("github.com"));
if (!match) throw new Error("Open github.com in Chrome first");

const tab = await chrome.user.claimTab(match);
const ax = await tab.ax.write("state");
emitText(ax.text);
```

---

## 4. Playwright-Style Locators, File Upload, Iframes & Network Debugging

```js
// Reuse `tab` from previous turn
await tab.getByLabel("Project Name").fill("agy-computer-use");
await tab.getByRole("button", { name: "Save Draft" }).click();
await tab.waitFor({ text: "Saved", timeoutMs: 5000 });

// Upload a local workspace file safely
await tab.setInputFiles("input[type='file']", ["./README.md"]);

// Inspect iframes & evaluate inside a nested frame
const frames = await tab.frames();
const child = frames.find((f) => f.parentId);
if (child) {
  emitText(await tab.evalInFrame(child.frameId, "document.title"));
}

// Check failed or 4xx/5xx API calls (query secrets automatically redacted)
const errors = await tab.network({ failedOnly: true, limit: 10 });
emitText({ apiErrors: errors });
```

---

## 5. Set-of-Mark (`annotate`) + High-DPI `zoom()` + Element Screenshot

```js
// Web SoM screenshot (labels interactive elements w1..wN and cleans up overlay)
const som = await tab.screenshot({ annotate: true });
emitText(som.annotations);

// Zoom 2x on a dense toolbar region
await tab.zoom({ x: 0, y: 0, width: 480, height: 120 });

// Capture a crisp 2x screenshot of one specific button
await tab.getByRole("button", { name: "Submit" }).screenshot();
```

---

## 6. Readable Page Markdown & JS Dialog Handling

```js
// 80-95% fewer tokens than AX trees for documentation / articles
const markdown = await tab.content({ maxChars: 12000 });
emitText(markdown);

// Handle alert / confirm / prompt dialogs cleanly
const dlg = await tab.getDialog();
if (dlg) {
  await tab.handleDialog({ accept: true });
}
```

---

## 7. Apple Vision OCR, Multi-Display & Human Takeover Guard (`v0.6`)

```js
// Inspect displays and extract on-screen text locally when AX labels are missing
const displays = await desktop.listDisplays();
const ocr = await desktop.ocr({ windowId: target.id, level: "fast" });
emitText({ displays, textCount: ocr.items.length, elapsedMs: ocr.elapsedMs });

// Click a non-AX canvas/toolbar label by OCR text, with visual click ripple & takeover guard
await desktop.showHud("AGY running OCR click · Esc or move mouse to stop");
await desktop.setGuardTakeover(true);
await desktop.clickText({ windowId: target.id, text: "Export", level: "accurate" });
```

---

## 8. Structured Web Extraction, `<select>`, WebMCP & Audit Timeline (`v0.6`)

```js
// Deterministic table/form extraction & selectOption
await tab.selectOption("#env-select", "Production");
const structured = await tab.extract();
emitText({ tables: structured.tables, fields: structured.fields });

// Call site-exposed WebMCP tools directly if navigator.modelContext exists
const discovered = await tab.webmcp().discover();
if (discovered.supported && discovered.tools.length > 0) {
  emitText(await tab.webmcp().call(discovered.tools[0].name, {}));
}

// Inspect sanitized desktop + Chrome action audit logs (also shown in CUA Control Deck UI)
emitText({ desktopAudit: desktop.history(10), chromeAudit: chrome.history(10) });
```

---

## 9. Interactive-Only Pruning, Semantic Find, Viewport Emulation & Offline Trace Replay (`v0.7`)

```js
// First-turn interactive-only compression (strips static prose, preserves controls)
const compact = await tab.ax.snapshot({ interactiveOnly: true });
const hits = await tab.find("Save Draft", { interactiveOnly: true });

// Responsive mobile viewport test & quiet cursor restoration on native click
await tab.setViewport({ width: 390, height: 844, mobile: true });
await desktop.click({ windowId: target.id, x: 240, y: 120, restoreCursor: true });
await tab.setViewport({ reset: true });

// Export self-contained offline HTML replay timeline with embedded thumbnails
const replay = trace.exportHtml();
emitText(replay);
```

---

## 10. Codex-Aligned Tab Lifecycle, Session Naming, `tab.ax.*` & Built-in Docs (`v0.8`)

```js
// Read built-in action confirmation or lifecycle guidance directly inside REPL
emitText(help("confirmations"));
const fullState = await desktop.getState();

// Name the Chrome tab group, mark deliverable vs handoff, and auto-emit AX diffs
await chrome.nameSession("Release QA");
const tab = await chrome.tabs.new("https://example.com");
await tab.ax.write("state", { interactiveOnly: true }); // auto-emits!

await tab.ax.setValue("e4", "alpha beta gamma");
await tab.ax.selectText("e4", "beta", { prefix: "alpha ", suffix: " gamma" });
await tab.ax.paste("e4", "DELTA");
await tab.waitForLoadState("complete");

// Keep opened tab for user instead of auto-closing temporary agent tabs on endTurn
tab.markDeliverable();
```
