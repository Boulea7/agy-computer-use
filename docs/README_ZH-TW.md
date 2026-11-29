# agy-computer-use

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](../LICENSE)
[![Platform: macOS arm64](https://img.shields.io/badge/macOS-14.0%2B%20(arm64)-000000.svg)](../native/macos-bridge/Package.swift)
[![Swift 6](https://img.shields.io/badge/Swift-6-F05138.svg)](../native/macos-bridge/Package.swift)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](../package.json)
[![Tests: 30 passed](https://img.shields.io/badge/tests-30%20passed-brightgreen.svg)](../tests/)

語言：[`简体中文`](../README.md) · [`English`](README_EN.md) · [`日本語`](README_JA.md)

> 100% 潔淨室開源的 **macOS 原生桌面 + 真實 Chrome 瀏覽器 Computer Use 執行期** 與 **Google AntiGravity 深度適配外掛**。
>
> 全面對齊 **Codex 最新規範的持久 JS REPL（自動回顯 `tab.ax.write()`、回合級標籤自動清理、`nameSession`、4 級確認策略、`help(topic)`）**、**Swift 6 + Apple Vision OCR**、**防提示注入 / 網域讀寫策略 / `LoopGuard` 熔斷 / 離線 HTML 軌跡回放**、統一 **`agy-cua` CLI** 與 **AntiGravity Control Deck MCP App**。

---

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

---

## 核心功能

- **macOS 原生桌面控制（`desktop.*` -> `MacOSBridgeTransport` -> `AGY Computer Use.app`）**：獨立簽章 TCC 權限載體、Codex 風格 `getState()` / `getApp()`、`interactiveOnly` 與 `disableDiffing` 支援、`desktop.click` 失效引用自愈、多顯示器與視窗調整、Apple Vision OCR（`ocr` / `clickText`）、選單列、`postToPid` 背景按鍵、`restoreCursor` 游標歸位、220ms 點擊波紋、人機搶占保護（`USER_INTERRUPTED`）與懸浮 HUD + `Esc` 急停。
- **真實 Chrome 控制（`chrome.*` -> `tab-ax` / `tab-media` / `tab-session` / `locators`）**：MV3 擴充套件（`127.0.0.1:18792` Token + Native Messaging 自動配對 + 50s 心跳斷線重連 + `nameSession` 分組命名 + `{ active: false }` 背景開頁 + 無 `innerHTML` 安全彈窗）與 Direct CDP 雙模；回合級標籤清理（`markDeliverable()` / `markHandoff()` / `requestUserTakeover()`）；自動回顯 `tab.ax.write()`、靜默 `get()`、`paste()`、`selectText()`、長按 `duration`、完整 Locator 擴充與 4 象限遮擋探測、`tab.find()`、`tab.setViewport()`、`url()`/`title()`/`waitForURL()`/`waitForLoadState()`、`extract()`、`webmcp()` 與 `clipboard`。
- **安全護欄、離線回放、統一 CLI 與 Control Deck（App 2.0 + CLI `agy` + IDE + SDK）**：內建 `help(topic)`/`docs.list()`（含 4 級確認策略）、隱藏提示注入攔截、`LoopGuard` 熔斷、`trace.exportHtml()` 純離線 HTML 回放、統一 `agy-cua` CLI（`status`、`doctor`、`policy --init`、`traces`）與互動式 Control Deck MCP App（顯示工作階段名稱與分頁來源標記）。詳見 [ANTIGRAVITY_SURFACES.md](ANTIGRAVITY_SURFACES.md)。

---

## 快速開始

```bash
git clone https://github.com/Boulea7/agy-computer-use.git
cd agy-computer-use
npm install
npm run build
npm run test:ts
npm run install:agy
npm run cli -- status
```

完整安裝、Chrome 擴充套件自動配對與各 MCP 用戶端整合步驟請參閱 [INSTALLATION.md](INSTALLATION.md) 與 [EXAMPLES.md](EXAMPLES.md)。

## 授權條款

採用 [MIT License](../LICENSE) 開源。
