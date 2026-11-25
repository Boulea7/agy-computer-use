# agy-computer-use

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](../LICENSE)
[![Platform: macOS arm64](https://img.shields.io/badge/macOS-14.0%2B%20(arm64)-000000.svg)](../native/macos-bridge/Package.swift)
[![Swift 6](https://img.shields.io/badge/Swift-6-F05138.svg)](../native/macos-bridge/Package.swift)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](../package.json)
[![Tests: 22 passed](https://img.shields.io/badge/tests-22%20passed-brightgreen.svg)](../tests/)

語言：[`简体中文`](../README.md) · [`English`](README_EN.md) · [`日本語`](README_JA.md)

> 100% 潔淨室開源的 **macOS 原生桌面 + 真實 Chrome 瀏覽器 Computer Use 執行期** 與 **Google AntiGravity 深度適配外掛**。
>
> 將 **OpenAI Codex 風格的持久 JS REPL 與增量 AX Diff**、**Peekaboo / cua-driver 的 Swift 原生引擎 + Apple Vision OCR**、**Claude Code 的高解析度局部 `zoom`**、**真實 Chrome 登入態接管** 與 **AntiGravity Control Deck MCP App** 整合至極簡 **4 個模型工具** 中。

---

## 本機實測基準（`npm run bench`）

> 測試環境：macOS 27.0.1 (`arm64`) · Node.js `v26.13.1` · Google Chrome 158（40 列互動式 SaaS 儀表板夾具 + live Antigravity 視窗）

| 指標 | v0.6 實測耗時 | 負載大小 / 估算 Token | 效益 |
|---|---:|---:|---|
| macOS `desktop.listWindows()` (中位數) | **0.8 ms** | — | 平行 AX 標題回填 + 常駐守護程序 |
| macOS `desktop.getWindowState()` 初次 / 無變化 Diff | **6.1 ms / 5.5 ms** | 2,522 / **148 chars** | 單次批量 AX IPC（較 v0.3 提速 **3.67x**） |
| macOS `ScreenCaptureKit` 截圖 (`1440x810`) | **80.7 ms** | 142.6 KB | 按需觸發硬體截圖 |
| **Apple Vision `desktop.ocr()` (fast)** | **98.0 ms** | **39 個識別文字項** | 本機支援中英日 OCR 與 `clickText` |
| Chrome 158 原始 CDP AX JSON | 6.2 ms | 238,139 chars (~59.5k tokens) | 未裁剪基線 |
| Chrome 158 精簡 AX (`tab.ax.snapshot`) | **9.5 ms** | 22,557 chars (~5.6k tokens) | 縮減 **90.5%** |
| Chrome 158 點擊變更後 **增量 AX Diff** | **7.7 ms** | **468 chars (~117 tokens)** | 相比原始 CDP 縮減 **99.8%**（支援失效引用自癒） |
| Chrome 158 `tab.content()` Markdown 正文 | **1.0 ms** | 971 chars (~243 tokens) | 適合閱讀與檢索任務 |
| **Chrome 158 `tab.extract()` 結構化提取** | **1.0 ms** | 1 張表 × 40 列 | 確定性擷取表格、標題、表單與連結 |
| **5 步批次 `cua_exec` REPL 單輪執行** | **63.3 ms** | 1 次 MCP 往返 | 自適應 DOM 靜默 + `MutationObserver`（提速 **2.25x**） |

---

## 核心功能

- **macOS 原生桌面控制（`desktop.*` -> `AGY Computer Use.app`）**：獨立簽章 TCC 權限載體（`com.boulea7.agy-computer-use`）、多顯示器清單與視窗調整（`listDisplays`、`setWindowFrame`、`minimizeWindow`）、Apple Vision OCR（`ocr` / `clickText`）、原生選單列（`listMenus` / `clickMenu`）、UTF-16 輸入、`postToPid` 背景按鍵、220ms 點擊波紋、人機滑鼠搶占保護（`USER_INTERRUPTED`）、預設敏感密碼庫阻斷策略（`policy.json`）與懸浮 HUD + `Esc` 急停。
- **真實 Chrome 控制（`chrome.*`）**：MV3 擴充套件（`127.0.0.1:18792` 隨機 Token + **Native Messaging 免複製自動配對**）與 Direct CDP 雙模備援；`claimTab` Fail-Closed 強校驗；`tab.ax.click()` 失效引用單次自癒；Playwright Locator、`selectOption()`、結構化 `extract()`、`webmcp()`、`setInputFiles()`、脫敏 `network()`、`iframe` 執行、JS 彈窗處理與網頁 SoM / `zoom`。
- **AntiGravity 全端整合與 Control Deck（App 2.0 + CLI `agy` + IDE + SDK）**：通過 `agy plugin validate --strict` 零警告校驗；`cua_status` 搭載交互式 **Control Deck MCP App**（`ui://agy-cua/control-deck.html`）呈現即時權限、顯示器、Chrome 認領狀態與 200 筆脫敏審計時間線；App/CLI/IDE 同時執行（Primary/Peer 18792 多工故障轉移），詳見 [ANTIGRAVITY_SURFACES.md](ANTIGRAVITY_SURFACES.md)。

---

## 快速開始

```bash
git clone https://github.com/Boulea7/agy-computer-use.git
cd agy-computer-use
npm install
npm run build
npm run test:ts
npm run install:agy
npm run doctor
```

完整安裝、Chrome 擴充套件自動配對與各 MCP 用戶端整合步驟請參閱 [INSTALLATION.md](INSTALLATION.md) 與 [EXAMPLES.md](EXAMPLES.md)。

## 授權條款

採用 [MIT License](../LICENSE) 開源。
