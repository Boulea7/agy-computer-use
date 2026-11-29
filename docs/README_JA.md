# agy-computer-use

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](../LICENSE)
[![Platform: macOS arm64](https://img.shields.io/badge/macOS-14.0%2B%20(arm64)-000000.svg)](../native/macos-bridge/Package.swift)
[![Swift 6](https://img.shields.io/badge/Swift-6-F05138.svg)](../native/macos-bridge/Package.swift)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](../package.json)
[![Tests: 30 passed](https://img.shields.io/badge/tests-30%20passed-brightgreen.svg)](../tests/)

言語：[`简体中文`](../README.md) · [`English`](README_EN.md) · [`繁體中文`](README_ZH-TW.md)

> クリーンルームで実装されたオープンソースの **macOS ネイティブデスクトップ + 実 Chrome ブラウザ Computer Use ランタイム** ＆ **Google AntiGravity 最適化プラグイン**。
>
> Codex 最新仕様準拠の **永続 JS REPL（自動出力 `tab.ax.write()`、ターン単位タブ自動整理、`nameSession`、4 段階確認ポリシー、`help(topic)`）**、**Swift 6 + Apple Vision OCR**、**インジェクション/ドメイン/無限ループ防御**、**オフライン HTML トレース再生**、統合 CLI **`agy-cua`**、および **Control Deck MCP App** をわずか **4 つのモデルツール** に統合しました。

---

## 実測ベンチマーク（`npm run bench`）

> 計測環境：macOS 27.0.1 (`arm64`) · Node.js `v26.13.1` · Google Chrome 158（40 行 SaaS ダッシュボード環境 + 実 Antigravity ウィンドウ）

| 計測項目 | v0.8 実測レイテンシ | ペイロード / 推定トークン | 効果 |
|---|---:|---:|---|
| macOS `desktop.listWindows()` (中央値) | **0.7 ms** | — | 並列 AX タイトル補完 + `MacOSBridgeTransport` |
| macOS `desktop.getWindowState()` 初回 / 変更なし差分 | **7.4 ms / 7.5 ms** | 3,038 / **149 chars** | 一括 AX IPC で **3.03 倍高速化**、差分 **95.1% 削減** |
| macOS `ScreenCaptureKit` キャプチャ (`1440x810`) | **84.8 ms** | 240.5 KB | 必要時のみ視覚取得 |
| **Apple Vision `desktop.ocr()` (fast)** | **93.9 ms** | **43 テキスト項目** | ローカル多言語 OCR ＆ `clickText` |
| Chrome 158 生 CDP AX JSON | 7.2 ms | 238,139 chars (~59.5k tokens) | ベースライン |
| Chrome 158 圧縮 AX (`tab.ax.snapshot`) | **10.3 ms** | 22,557 chars (~5.6k tokens) | **-90.5%** 削減 |
| **Chrome 158 操作要素特化 (`interactiveOnly: true`)** | **6.9 ms** | **4,062 chars (~1,016 tokens)** | 生 CDP 比 **-98.3%**（圧縮ツリー比さらに **-82.0%**） |
| Chrome 158 操作後の **差分 AX Diff** | **6.6 ms** | **468 chars (~117 tokens)** | 生 CDP 比 **-99.8%**（macOS/Web 両面で失効参照自己修復） |
| **Chrome 158 セマンティック検索 (`tab.find()`)** | **2.2 ms** | 1 件ヒット | Shadow DOM 貫通 + スコア順 + 被覆状態判定 |
| Chrome 158 `tab.content()` Markdown 抽出 | **1.2 ms** | 971 chars (~243 tokens) | 非表示インジェクション罠を除外 |
| **Chrome 158 `tab.extract()` 構造化抽出** | **0.9 ms** | 1 テーブル × 40 行 | 見出し・表・フォーム・リンクを JSON 抽出 |
| **5 ステップ一括 `cua_exec` REPL 実行** | **64.3 ms** | 1 MCP 呼び出し | 適応的 DOM 待機＋`MutationObserver`（**2.22 倍高速化**） |

---

## 主な機能

- **macOS ネイティブデスクトップ制御（`desktop.*` -> `MacOSBridgeTransport` -> `AGY Computer Use.app`）**：署名済み独立 TCC バンドル、`desktop.getState()` / `getApp()`、`interactiveOnly` ＆ `disableDiffing`、`desktop.click` 失効参照自己修復、マルチディスプレイ管理、Apple Vision OCR（`ocr` / `clickText`）、メニューバー操作、UTF-16 入力、`postToPid` バックグラウンドキー送信、`restoreCursor` カーソル復元、220ms クリックリップル、人間操作検知（`USER_INTERRUPTED`）、機密アプリブロック、フローティング HUD ＆ `Esc` 緊急停止。
- **実 Chrome 制御（`chrome.*` -> `tab-ax` / `tab-media` / `tab-session` / `locators`）**：MV3 拡張機能（`127.0.0.1:18792` トークン認証 + Native Messaging 自動ペアリング + 50 秒心拍タイムアウト再接続 + `nameSession` グループ命名 + `{ active: false }` バックグラウンドタブ + `innerHTML` 不使用ポップアップ）＋ Direct CDP フォールバック；ターン単位のタブ自動整理（`markDeliverable()` / `markHandoff()` / `requestUserTakeover()`）；自動出力 `tab.ax.write()`、サイレント `get()`、`paste()`、`selectText()`、長押し `duration`、Playwright ロケーター拡充と 4 象限被覆検知、`tab.find()`、`tab.setViewport()`、`url()`/`title()`/`waitForURL()`/`waitForLoadState()`、`extract()`、`webmcp()`、`clipboard`、`setInputFiles()`、`network()`、`frames()`、JS ダイアログ、Web SoM ＆ `zoom`。
- **防御・トレース再生・統合 CLI ＆ Control Deck（App 2.0 + CLI `agy` + IDE + SDK）**：組み込み `help(topic)` / `docs.list()`（4 段階確認ポリシー収録）、`agy plugin validate --strict` ゼロ警告準拠、インジェクション検知・`LoopGuard` 遮断、`trace.exportHtml()` オフライン HTML 再生、統合 CLI `agy-cua`（`status`、`doctor`、`policy --init`、`traces`）、対話型 **Control Deck MCP App**（詳細：[ANTIGRAVITY_SURFACES.md](ANTIGRAVITY_SURFACES.md)）。

---

## クイックスタート

```bash
git clone https://github.com/Boulea7/agy-computer-use.git
cd agy-computer-use
npm install
npm run build
npm run test:ts
npm run install:agy
npm run cli -- status
```

詳細なセットアップ手順とサンプル集は [INSTALLATION.md](INSTALLATION.md) と [EXAMPLES.md](EXAMPLES.md) をご覧ください。

## ライセンス

[MIT License](../LICENSE) の下で公開されています。
