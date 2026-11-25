# agy-computer-use

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](../LICENSE)
[![Platform: macOS arm64](https://img.shields.io/badge/macOS-14.0%2B%20(arm64)-000000.svg)](../native/macos-bridge/Package.swift)
[![Swift 6](https://img.shields.io/badge/Swift-6-F05138.svg)](../native/macos-bridge/Package.swift)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](../package.json)
[![Tests: 27 passed](https://img.shields.io/badge/tests-27%20passed-brightgreen.svg)](../tests/)

言語：[`简体中文`](../README.md) · [`English`](README_EN.md) · [`繁體中文`](README_ZH-TW.md)

> クリーンルームで実装されたオープンソースの **macOS ネイティブデスクトップ + 実 Chrome ブラウザ Computer Use ランタイム** ＆ **Google AntiGravity 最適化プラグイン**。
>
> OpenAI Codex 風の **永続 JS REPL と差分 AX Diff**、Peekaboo/cua-driver 風の **Swift 6 ネイティブ制御 + Apple Vision OCR**、Claude Code 風の **高精細 `zoom`**、**インジェクション/ドメイン/無限ループ防御**、**オフライン HTML トレース再生**、および **対話型 Control Deck MCP App** をわずか **4 つのモデルツール** に統合しました。

---

## 実測ベンチマーク（`npm run bench`）

> 計測環境：macOS 27.0.1 (`arm64`) · Node.js `v26.13.1` · Google Chrome 158（40 行 SaaS ダッシュボード環境 + 実 Antigravity ウィンドウ）

| 計測項目 | v0.7 実測レイテンシ | ペイロード / 推定トークン | 効果 |
|---|---:|---:|---|
| macOS `desktop.listWindows()` (中央値) | **0.6 ms** | — | 並列 AX タイトル補完 + 常駐 `serve` |
| macOS `desktop.getWindowState()` 初回 / 変更なし差分 | **6.4 ms / 5.7 ms** | 2,440 / **148 chars** | 一括 AX IPC で **3.50 倍高速化**、差分 **93.9% 削減** |
| macOS `ScreenCaptureKit` キャプチャ (`1440x810`) | **82.7 ms** | 220.7 KB | 必要時のみ視覚取得 |
| **Apple Vision `desktop.ocr()` (fast)** | **90.6 ms** | **43 テキスト項目** | ローカル多言語 OCR ＆ `clickText` |
| Chrome 158 生 CDP AX JSON | 8.2 ms | 238,139 chars (~59.5k tokens) | ベースライン |
| Chrome 158 圧縮 AX (`tab.ax.snapshot`) | **8.0 ms** | 22,557 chars (~5.6k tokens) | **-90.5%** 削減 |
| **Chrome 158 操作要素特化 (`interactiveOnly: true`)** | **6.9 ms** | **4,062 chars (~1,016 tokens)** | 生 CDP 比 **-98.3%**（圧縮ツリー比さらに **-82.0%**） |
| Chrome 158 操作後の **差分 AX Diff** | **6.5 ms** | **468 chars (~117 tokens)** | 生 CDP 比 **-99.8%**（macOS/Web 両面で失効参照自己修復） |
| **Chrome 158 セマンティック検索 (`tab.find()`)** | **1.7 ms** | 1 件ヒット | Shadow DOM 貫通 + スコア順 + 被覆状態判定 |
| Chrome 158 `tab.content()` Markdown 抽出 | **1.5 ms** | 971 chars (~243 tokens) | 非表示インジェクション罠を除外 |
| **Chrome 158 `tab.extract()` 構造化抽出** | **0.9 ms** | 1 テーブル × 40 行 | 見出し・表・フォーム・リンクを JSON 抽出 |
| **5 ステップ一括 `cua_exec` REPL 実行** | **65.2 ms** | 1 MCP 呼び出し | 適応的 DOM 待機＋`MutationObserver`（**2.19 倍高速化**） |

---

## 主な機能

- **macOS ネイティブデスクトップ制御（`desktop.*` -> `AGY Computer Use.app`）**：署名済み独立 TCC バンドル、`interactiveOnly` 圧縮、`desktop.click` 失効参照自己修復、マルチディスプレイ管理、Apple Vision OCR（`ocr` / `clickText`）、メニューバー操作、`postToPid` バックグラウンドキー送信、`restoreCursor` カーソル自動復元、220ms クリックリップル、人間操作検知（`USER_INTERRUPTED`）、機密アプリブロック、フローティング HUD ＆ `Esc` 緊急停止。
- **実 Chrome 制御（`chrome.*`）**：MV3 拡張機能（`127.0.0.1:18792` トークン認証 + **Native Messaging 自動ペアリング** + `{ active: false }` バックグラウンドタブ作成）＋ Direct CDP フォールバック、Fail-Closed な `claimTab` ＋ ワイルドカードドメイン制御、Playwright 風ロケーターの 4 象限被覆検知（`{ force: true }` 対応）、`tab.find()`、`tab.setViewport()`、`selectOption()`、構造化 `extract()`、`webmcp()`、`setInputFiles()`、秘匿化済み `network()`、`iframe` 評価、JS ダイアログ、Web SoM ＆ `zoom`。
- **防御ガードレール・トレース再生 ＆ Control Deck（App 2.0 + CLI `agy` + IDE + SDK）**：`agy plugin validate --strict` ゼロ警告準拠、プロンプトインジェクション検知・`LoopGuard` 暴走遮断、`trace.exportHtml()` オフライン HTML 再生レポート出力、`cua_status` に接続された対話型 **Control Deck MCP App**（詳細：[ANTIGRAVITY_SURFACES.md](ANTIGRAVITY_SURFACES.md)）。

---

## クイックスタート

```bash
git clone https://github.com/Boulea7/agy-computer-use.git
cd agy-computer-use
npm install
npm run build
npm run test:ts
npm run install:agy
npm run doctor
```

詳細なセットアップ手順とサンプル集は [INSTALLATION.md](INSTALLATION.md) と [EXAMPLES.md](EXAMPLES.md) をご覧ください。

## ライセンス

[MIT License](../LICENSE) の下で公開されています。
