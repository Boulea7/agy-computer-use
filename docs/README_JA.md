# agy-computer-use

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](../LICENSE)
[![Platform: macOS arm64](https://img.shields.io/badge/macOS-14.0%2B%20(arm64)-000000.svg)](../native/macos-bridge/Package.swift)
[![Swift 6](https://img.shields.io/badge/Swift-6-F05138.svg)](../native/macos-bridge/Package.swift)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](../package.json)
[![Tests: 19 passed](https://img.shields.io/badge/tests-19%20passed-brightgreen.svg)](../tests/)

言語：[`简体中文`](../README.md) · [`English`](README_EN.md) · [`繁體中文`](README_ZH-TW.md)

> クリーンルームで実装されたオープンソースの **macOS ネイティブデスクトップ + 実 Chrome ブラウザ Computer Use ランタイム** ＆ **Google AntiGravity 最適化プラグイン**。
>
> OpenAI Codex 風の **永続 JS REPL と差分 AX Diff**、Peekaboo/cua-driver 風の **Swift 6 ネイティブ制御**、Claude Code 風の **高精細 `zoom`**、および **ログイン済み Chrome の安全な引き継ぎ** を、わずか **4 つの MCP ツール** に統合しました。

---

## 実測ベンチマーク（`npm run bench`）

> 計測環境：macOS 27.0.1 (`arm64`) · Node.js `v26.13.1` · Google Chrome 158（40 行 SaaS ダッシュボード環境）

| 計測項目 | 実測レイテンシ | ペイロード / 推定トークン | 効果 |
|---|---:|---:|---|
| macOS `desktop.listWindows()` (中央値) | **1.1 ms** | — | 常駐 Swift `serve` デーモン |
| macOS `desktop.getWindowState()` 初回 / 変更なし差分 | **22.4 ms / 12.9 ms** | 2,103 / **131 chars** | 変更なし時 **93.8% 削減** |
| macOS `ScreenCaptureKit` キャプチャ (`1440x810`) | **77.1 ms** | 74.4 KB | 必要時のみ視覚取得 |
| Chrome 158 生 CDP AX JSON | 6.7 ms | 238,139 chars (~59.5k tokens) | ベースライン |
| Chrome 158 圧縮 AX (`tab.ax.snapshot`) | **7.5 ms** | 22,557 chars (~5.6k tokens) | **-90.5%** 削減 |
| Chrome 158 操作後の **差分 AX Diff** | **10.0 ms** | **468 chars (~117 tokens)** | 生 CDP 比 **-99.8%**（安定 `eN` 参照維持） |
| Chrome 158 `tab.content()` Markdown 抽出 | **1.6 ms** | 971 chars (~243 tokens) | 記事・ドキュメント読解に最適 |
| **5 ステップ一括 `cua_exec` REPL 実行** | **142.6 ms** | 1 MCP 呼び出し | `fill + click + waitFor + snapshot + network` |

---

## 主な機能

- **macOS ネイティブデスクトップ制御（`desktop.*` -> `AGY Computer Use.app`）**：署名済み独立 TCC バンドル（`com.boulea7.agy-computer-use`）、AX ウィンドウタイトル補完、メニューバー操作（`listMenus` / `clickMenu`）、UTF-16 入力、`postToPid` バックグラウンドキー送信、`ScreenCaptureKit` SoM 注釈、2 倍 `zoom`、フローティング HUD ＆ `Esc` 緊急停止。
- **実 Chrome 制御（`chrome.*`）**：MV3 拡張機能（`127.0.0.1:18792` トークン認証 + **Native Messaging 自動ペアリング**）および Direct CDP フォールバック、Fail-Closed な `claimTab`、Playwright 風ロケーター（Shadow DOM 貫通・要素スクリーンショット対応）、安全なファイルアップロード（`setInputFiles`）、秘匿化済みネットワークログ（`network`）、`iframe` 評価、JS ダイアログ制御、Web SoM ＆ `zoom`。
- **AntiGravity マルチサーフェス完全対応（App 2.0 + CLI `agy` + IDE + SDK）**：`agy plugin validate --strict` ゼロ警告準拠、`cua_exec`/`cua_status` の `eager` 事前ロード、Primary/Peer Chrome リレー多重化＋自動フェイルオーバー、PID 単位の IPC ソケット分離により App・CLI・IDE の同時起動に対応（詳細：[ANTIGRAVITY_SURFACES.md](ANTIGRAVITY_SURFACES.md)）。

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
