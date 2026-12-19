# agy-computer-use

[简体中文](../README.md) · [繁體中文](README_ZH-TW.md) · [English](README_EN.md) · 日本語 · [Русский](README_RU.md)

[![CI](https://github.com/Boulea7/agy-computer-use/actions/workflows/ci.yml/badge.svg)](../.github/workflows/ci.yml) · [MIT](../LICENSE) · [macOS 14+](../native/macos-bridge/Package.swift) · [Node.js 20+](../package.json)

macOS のウインドウと Chrome のページを同じ MCP セッションで操作できます。まずアクセシビリティツリー（AX）でボタンなどを探し、独自に描画された文字は Apple Vision OCR で読み取ります。JavaScript の変数は次の呼び出しでも使えるので、ウインドウやタブを毎回探し直す必要はありません。

## ビルドと接続

macOS 14 以降、Xcode Command Line Tools、Swift 5.10 以降、Node.js 20 以降、npm が必要です。デスクトップだけを操作する場合は Chrome を省略できます。全テストを実行する場合（`npm run test:ts`）は Google Chrome を `/Applications` にインストールしてください。

```bash
git clone https://github.com/Boulea7/agy-computer-use.git
cd agy-computer-use
npm ci
npm run build
```

> [`45b91c8` のビルド](https://github.com/Boulea7/agy-computer-use/actions/runs/46279116100/job/141397026137)は Swift ブリッジのエントリーポイントで `@main` が競合したため失敗しました。ビルドの成功を確認してからクライアントを接続してください。配布ファイルに手順書がない場合は[オンライン版](https://github.com/Boulea7/agy-computer-use/tree/main/docs)をご覧ください。

1. **クライアントを選びます。** AntiGravity では `npm run install:agy` でプラグインを `~/.gemini/config/plugins/agy-computer-use/` にインストールします。ほかの MCP クライアントでは、`dist/index.js` の絶対パスを引数に指定して stdio で `node` を起動します。ビルド先のディレクトリはそのまま残してください。
2. **必要な権限を設定します。** 「システム設定」→「プライバシーとセキュリティ」で、macOS が示すアプリに「アクセシビリティ」を許可します。スクリーンショット、拡大表示、デスクトップの OCR には画面収録の許可も必要です。
3. **Chrome を使う場合** は MCP サーバーを起動し、`chrome://extensions` でデベロッパー モードを有効にします。[AGY Chrome Bridge](../packages/chrome-extension/) をパッケージ化されていない拡張機能として読み込み、次のコマンドに拡張機能の ID を指定して実行します。ポップアップで **Auto-Pair** を押し、**Connected** と表示されることを確認します。

```bash
npm run pair:chrome -- --extension-id YOUR_EXTENSION_ID
```

## 動作確認

`npm run doctor` を実行し、`swiftBinary.ok` と `replSelfTest.ok` が両方とも `true` になることを確認します。`macosPermissions.axTrusted` が `false` の場合はアクセシビリティの設定を確認してください。`antigravityPlugin.installed` は AntiGravity にグローバルインストールした場合のみ確認します。

クライアントで `cua_status` を呼び出し、次のコードを `cua_exec` の `code` に渡します。ページを開かずにウインドウ数とブラウザーの接続状態を確認できます。

```js
emitText({ windows: (await desktop.listWindows()).length, backend: (await chrome.status()).backend })
```

`backend` は拡張機能を使う場合は `extension`、直接接続の場合は `cdp`、未接続の場合は `disconnected` になります。

`cua_reset` で変数と差分キャッシュを消去できます。`cua_end_turn` を呼ぶ前に、残すタブには `tab.markDeliverable()`、人が操作を引き継ぐタブには `tab.markHandoff()` を使います。既定ではエージェントが作成した未指定の一時タブが閉じます。信頼できるクライアントだけを接続し、操作記録の共有前に個人情報が含まれていないか確認してください。

[設定とトラブル対処](INSTALLATION.md) · [使用例](EXAMPLES.md) · [設計](ARCHITECTURE.md) · [クライアント連携](ANTIGRAVITY_SURFACES.md) · [モジュール一覧](PROJECT_INDEX.md) · [性能比較](COMPARISON.md) · [調査報告](RESEARCH_REPORT.md) · [変更履歴](../CHANGELOG.md) · [貢献ガイド](CONTRIBUTING_EN.md) · [セキュリティ](../SECURITY.md) · [プライバシー](../PRIVACY.md) · [作者](../AUTHORS.md)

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

## 主な機能

- **macOS ネイティブデスクトップ制御（`desktop.*` -> `MacOSBridgeTransport` -> `AGY Computer Use.app`）**：署名済み独立 TCC バンドル、`desktop.getState()` / `getApp()`、`interactiveOnly` ＆ `disableDiffing`、`desktop.click` 失効参照自己修復、マルチディスプレイ管理、Apple Vision OCR（`ocr` / `clickText`）、メニューバー操作、UTF-16 入力、`postToPid` バックグラウンドキー送信、`restoreCursor` カーソル復元、220ms クリックリップル、人間操作検知（`USER_INTERRUPTED`）、機密アプリブロック、フローティング HUD ＆ `Esc` 緊急停止。
- **実 Chrome 制御（`chrome.*` -> `tab-ax` / `tab-media` / `tab-session` / `locators`）**：MV3 拡張機能（`127.0.0.1:18792` トークン認証 + Native Messaging 自動ペアリング + 50 秒心拍タイムアウト再接続 + `nameSession` グループ命名 + `{ active: false }` バックグラウンドタブ + `innerHTML` 不使用ポップアップ）＋ Direct CDP フォールバック；ターン単位のタブ自動整理（`markDeliverable()` / `markHandoff()` / `requestUserTakeover()`）；自動出力 `tab.ax.write()`、サイレント `get()`、`paste()`、`selectText()`、長押し `duration`、Playwright ロケーター拡充と 4 象限被覆検知、`tab.find()`、`tab.setViewport()`、`url()`/`title()`/`waitForURL()`/`waitForLoadState()`、`extract()`、`webmcp()`、`clipboard`、`setInputFiles()`、`network()`、`frames()`、JS ダイアログ、Web SoM ＆ `zoom`。
- **防御・トレース再生・統合 CLI ＆ Control Deck（App 2.0 + CLI `agy` + IDE + SDK）**：組み込み `help(topic)` / `docs.list()`（4 段階確認ポリシー収録）、インジェクション検知・`LoopGuard` 遮断、`trace.exportHtml()` オフライン HTML 再生、統合 CLI `agy-cua`（`status`、`doctor`、`policy --init`、`traces`）、対話型 **Control Deck MCP App**（詳細：[ANTIGRAVITY_SURFACES.md](ANTIGRAVITY_SURFACES.md)）。
