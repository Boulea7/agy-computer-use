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
