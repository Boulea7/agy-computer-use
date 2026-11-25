# agy-computer-use

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](../LICENSE)
[![Platform: macOS arm64](https://img.shields.io/badge/macOS-14.0%2B%20(arm64)-000000.svg)](../native/macos-bridge/Package.swift)
[![Swift 6](https://img.shields.io/badge/Swift-6-F05138.svg)](../native/macos-bridge/Package.swift)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](../package.json)
[![Tests: 22 passed](https://img.shields.io/badge/tests-22%20passed-brightgreen.svg)](../tests/)

言語：[`简体中文`](../README.md) · [`English`](README_EN.md) · [`繁體中文`](README_ZH-TW.md)

> クリーンルームで実装されたオープンソースの **macOS ネイティブデスクトップ + 実 Chrome ブラウザ Computer Use ランタイム** ＆ **Google AntiGravity 最適化プラグイン**。
>
> OpenAI Codex 風の **永続 JS REPL と差分 AX Diff**、Peekaboo/cua-driver 風の **Swift 6 ネイティブ制御 + Apple Vision OCR**、Claude Code 風の **高精細 `zoom`**、**ログイン済み Chrome 引き継ぎ**、および **対話型 Control Deck MCP App** をわずか **4 つのモデルツール** に統合しました。

---

## 実測ベンチマーク（`npm run bench`）

> 計測環境：macOS 27.0.1 (`arm64`) · Node.js `v26.13.1` · Google Chrome 158（40 行 SaaS ダッシュボード環境 + 実 Antigravity ウィンドウ）

| 計測項目 | v0.6 実測レイテンシ | ペイロード / 推定トークン | 効果 |
|---|---:|---:|---|
| macOS `desktop.listWindows()` (中央値) | **0.8 ms** | — | 並列 AX タイトル補完 + 常駐 `serve` |
| macOS `desktop.getWindowState()` 初回 / 変更なし差分 | **6.1 ms / 5.5 ms** | 2,522 / **148 chars** | 一括 AX IPC で **3.67 倍高速化**、差分 **94.1% 削減** |
| macOS `ScreenCaptureKit` キャプチャ (`1440x810`) | **80.7 ms** | 142.6 KB | 必要時のみ視覚取得 |
| **Apple Vision `desktop.ocr()` (fast)** | **98.0 ms** | **39 テキスト項目** | ローカル多言語 OCR ＆ `clickText` |
| Chrome 158 生 CDP AX JSON | 6.2 ms | 238,139 chars (~59.5k tokens) | ベースライン |
| Chrome 158 圧縮 AX (`tab.ax.snapshot`) | **9.5 ms** | 22,557 chars (~5.6k tokens) | **-90.5%** 削減 |
| Chrome 158 操作後の **差分 AX Diff** | **7.7 ms** | **468 chars (~117 tokens)** | 生 CDP 比 **-99.8%**（失効参照の自己修復に対応） |
| Chrome 158 `tab.content()` Markdown 抽出 | **1.0 ms** | 971 chars (~243 tokens) | 記事・ドキュメント読解に最適 |
| **Chrome 158 `tab.extract()` 構造化抽出** | **1.0 ms** | 1 テーブル × 40 行 | 見出し・表・フォーム・リンクを JSON 抽出 |
| **5 ステップ一括 `cua_exec` REPL 実行** | **63.3 ms** | 1 MCP 呼び出し | 適応的 DOM 待機＋`MutationObserver`（**2.25 倍高速化**） |

---

## 主な機能

- **macOS ネイティブデスクトップ制御（`desktop.*` -> `AGY Computer Use.app`）**：署名済み独立 TCC バンドル（`com.boulea7.agy-computer-use`）、マルチディスプレイ管理（`listDisplays`、`setWindowFrame`、`minimizeWindow`）、Apple Vision OCR（`ocr` / `clickText`）、メニューバー操作（`listMenus` / `clickMenu`）、UTF-16 入力、`postToPid` バックグラウンドキー送信、220ms クリックリップル、人間操作検知（`USER_INTERRUPTED`）、機密アプリブロック（`policy.json` で上書き可能）、フローティング HUD ＆ `Esc` 緊急停止。
- **実 Chrome 制御（`chrome.*`）**：MV3 拡張機能（`127.0.0.1:18792` トークン認証 + **Native Messaging 自動ペアリング**）および Direct CDP フォールバック、Fail-Closed な `claimTab`、`tab.ax.click()` 失効参照自己修復、Playwright 風ロケーター、`selectOption()`、構造化 `extract()`、`webmcp()`、`setInputFiles()`、秘匿化済み `network()`、`iframe` 評価、JS ダイアログ制御、Web SoM ＆ `zoom`。
- **AntiGravity 完全統合 ＆ Control Deck（App 2.0 + CLI `agy` + IDE + SDK）**：`agy plugin validate --strict` ゼロ警告準拠、`cua_status` に接続された対話型 **Control Deck MCP App**（`ui://agy-cua/control-deck.html`）による権限・画面・監査ログ可視化、Primary/Peer リレー多重化＋自動フェイルオーバー（詳細：[ANTIGRAVITY_SURFACES.md](ANTIGRAVITY_SURFACES.md)）。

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
