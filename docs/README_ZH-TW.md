# agy-computer-use

[简体中文](../README.md) · 繁體中文 · [English](README_EN.md) · [日本語](README_JA.md) · [Русский](README_RU.md)

[![CI](https://github.com/Boulea7/agy-computer-use/actions/workflows/ci.yml/badge.svg)](../.github/workflows/ci.yml) · [MIT](../LICENSE) · [macOS 14+](../native/macos-bridge/Package.swift) · [Node.js 20+](../package.json)

在同一個 MCP 工作階段讀取 macOS 視窗與 Chrome 網頁。先透過輔助使用樹（AX）找出控制項，遇到自行繪製的介面再用 Apple Vision OCR 辨識文字。JavaScript 執行環境會保留變數，方便下次沿用視窗與分頁。

## 建置與連線

需要 macOS 14 以上、Xcode 命令列工具、Swift 5.10 以上、Node.js 20 以上與 npm。只操作桌面時可省略 Chrome。完整測試 `npm run test:ts` 需要將 Google Chrome 安裝在 `/Applications`。

```bash
git clone https://github.com/Boulea7/agy-computer-use.git
cd agy-computer-use
npm ci
npm run build
```

> [提交 `45b91c8` 的建置記錄](https://github.com/Boulea7/agy-computer-use/actions/runs/46279116100/job/141397026137)顯示，Swift 編譯器在原生橋接程式的進入點回報 `@main` 衝突。請先確認建置成功，再連接用戶端。若發行包未附文件，可參閱[線上文件](https://github.com/Boulea7/agy-computer-use/tree/main/docs)。

1. **選擇用戶端**。AntiGravity 使用者執行 `npm run install:agy`，外掛會安裝到 `~/.gemini/config/plugins/agy-computer-use/`。其他 MCP 用戶端透過 stdio 啟動 `node`，引數為專案中 `dist/index.js` 的絕對路徑。請保留建置目錄。
2. **設定權限**。在系統設定的「隱私權與安全性」中，依提示為對應的 App 開啟「輔助使用」。擷取畫面、局部放大及 OCR 也需要螢幕錄製權限。
3. **選用 Chrome 擴充功能**。啟動 MCP 伺服器，在 `chrome://extensions` 開啟開發人員模式，載入未封裝的 [AGY Chrome Bridge](../packages/chrome-extension/)。將下方的 ID 換成擴充功能 ID，執行後在彈出視窗按 **Auto-Pair**，確認顯示 **Connected**。

```bash
npm run pair:chrome -- --extension-id YOUR_EXTENSION_ID
```

## 驗證連線

執行 `npm run doctor`，確認 `swiftBinary.ok` 和 `replSelfTest.ok` 都是 `true`。若 `macosPermissions.axTrusted` 為 `false`，請檢查輔助使用權限。只有全域安裝 AntiGravity 外掛時才需確認 `antigravityPlugin.installed`。

在用戶端呼叫 `cua_status`，再將下列程式碼填入 `cua_exec` 的 `code` 欄位。執行後會顯示視窗數量及瀏覽器連線狀態，無須開啟網頁。

```js
emitText({ windows: (await desktop.listWindows()).length, backend: (await chrome.status()).backend })
```

使用擴充功能時，`backend` 應為 `extension`。直接連線時會顯示 `cdp`，尚未連線時則是 `disconnected`。

用 `cua_reset` 清除變數和差異快取。呼叫 `cua_end_turn` 之前，對要保留的結果分頁呼叫 `tab.markDeliverable()`，需要由人接手的分頁則用 `tab.markHandoff()`。預設會關閉代理程式建立且未標記的暫存分頁。請只連接受信任的用戶端，分享操作紀錄前先檢查有無個人資料。

[安裝與疑難排解](INSTALLATION.md) · [操作範例](EXAMPLES.md) · [架構](ARCHITECTURE.md) · [多用戶端](ANTIGRAVITY_SURFACES.md) · [模組索引](PROJECT_INDEX.md) · [效能比較](COMPARISON.md) · [研究報告](RESEARCH_REPORT.md) · [版本紀錄](../CHANGELOG.md) · [參與貢獻](../CONTRIBUTING.md) · [安全性](../SECURITY.md) · [隱私權](../PRIVACY.md) · [作者](../AUTHORS.md)

## 本機實測基準（`npm run bench`）

> 測試環境：macOS 27.0.1 (`arm64`) · Node.js `v26.13.1` · Google Chrome 158（40 列互動式 SaaS 儀表板夾具 + live Antigravity 視窗）

| 指標 | v0.8 實測耗時 | 負載大小 / 估算 Token | 效益 |
|---|---:|---:|---|
| macOS `desktop.listWindows()` (中位數) | **0.7 ms** | — | 平行 AX 標題回填 + `MacOSBridgeTransport` |
| macOS `desktop.getWindowState()` 初次 / 無變化 Diff | **7.4 ms / 7.5 ms** | 3,038 / **149 chars** | 單次批量 AX IPC（較 v0.3 提速 **3.03x**） |
| macOS `ScreenCaptureKit` 截圖 (`1440x810`) | **84.8 ms** | 240.5 KB | 按需觸發硬體截圖 |
| **Apple Vision `desktop.ocr()` (fast)** | **93.9 ms** | **43 個識別文字項** | 本機支援中英日 OCR 與 `clickText` |
| Chrome 158 原始 CDP AX JSON | 7.2 ms | 238,139 chars (~59.5k tokens) | 未裁剪基線 |
| Chrome 158 精簡 AX (`tab.ax.snapshot`) | **10.3 ms** | 22,557 chars (~5.6k tokens) | 縮減 **90.5%** |
| **Chrome 158 僅互動控制項 (`interactiveOnly: true`)** | **6.9 ms** | **4,062 chars (~1,016 tokens)** | 相比原始 CDP 縮減 **98.3%**（較精簡樹再降 **82.0%**） |
| Chrome 158 點擊變更後 **增量 AX Diff** | **6.6 ms** | **468 chars (~117 tokens)** | 相比原始 CDP 縮減 **99.8%**（支援雙端失效引用自癒） |
| **Chrome 158 語意搜尋 (`tab.find()`)** | **2.2 ms** | 1 筆排序命中 | 穿透 Shadow DOM + 遮擋標記 |
| Chrome 158 `tab.content()` Markdown 正文 | **1.2 ms** | 971 chars (~243 tokens) | 自動過濾隱藏 CSS/離屏注入陷阱 |
| **Chrome 158 `tab.extract()` 結構化提取** | **0.9 ms** | 1 張表 × 40 列 | 確定性擷取表格、標題、表單與連結 |
| **5 步批次 `cua_exec` REPL 單輪執行** | **64.3 ms** | 1 次 MCP 往返 | 自適應 DOM 靜默 + `MutationObserver`（提速 **2.22x**） |

## 核心功能

- **macOS 原生桌面控制（`desktop.*` -> `MacOSBridgeTransport` -> `AGY Computer Use.app`）**：獨立簽章 TCC 權限載體、Codex 風格 `getState()` / `getApp()`、`interactiveOnly` 與 `disableDiffing` 支援、`desktop.click` 失效引用自愈、多顯示器與視窗調整、Apple Vision OCR（`ocr` / `clickText`）、選單列、`postToPid` 背景按鍵、`restoreCursor` 游標歸位、220ms 點擊波紋、人機搶占保護（`USER_INTERRUPTED`）與懸浮 HUD + `Esc` 急停。
- **真實 Chrome 控制（`chrome.*` -> `tab-ax` / `tab-media` / `tab-session` / `locators`）**：MV3 擴充套件（`127.0.0.1:18792` Token + Native Messaging 自動配對 + 50s 心跳斷線重連 + `nameSession` 分組命名 + `{ active: false }` 背景開頁 + 無 `innerHTML` 安全彈窗）與 Direct CDP 雙模；回合級標籤清理（`markDeliverable()` / `markHandoff()` / `requestUserTakeover()`）；自動回顯 `tab.ax.write()`、靜默 `get()`、`paste()`、`selectText()`、長按 `duration`、完整 Locator 擴充與 4 象限遮擋探測、`tab.find()`、`tab.setViewport()`、`url()`/`title()`/`waitForURL()`/`waitForLoadState()`、`extract()`、`webmcp()` 與 `clipboard`。
- **安全護欄、離線回放、統一 CLI 與 Control Deck（App 2.0 + CLI `agy` + IDE + SDK）**：內建 `help(topic)`/`docs.list()`（含 4 級確認策略）、隱藏提示注入攔截、`LoopGuard` 熔斷、`trace.exportHtml()` 純離線 HTML 回放、統一 `agy-cua` CLI（`status`、`doctor`、`policy --init`、`traces`）與互動式 Control Deck MCP App（顯示工作階段名稱與分頁來源標記）。詳見 [ANTIGRAVITY_SURFACES.md](ANTIGRAVITY_SURFACES.md)。
