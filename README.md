# agy-computer-use

简体中文 · [繁體中文](docs/README_ZH-TW.md) · [English](docs/README_EN.md) · [日本語](docs/README_JA.md) · [Русский](docs/README_RU.md)

[![CI](https://github.com/Boulea7/agy-computer-use/actions/workflows/ci.yml/badge.svg)](.github/workflows/ci.yml) · [MIT](LICENSE) · [macOS 14+](native/macos-bridge/Package.swift) · [Node.js 20+](package.json)

通过同一个 MCP 会话读取 macOS 窗口和 Chrome 页面。可以先用辅助功能树（AX）找到控件，再用 Apple Vision OCR 读取自绘区域。持久 JavaScript 环境会保留变量，方便下一次调用复用窗口和标签页。

## 构建与接入

需要 macOS 14+、Xcode 命令行工具、Swift 5.10+、Node.js 20+ 和 npm。仅使用桌面功能可不装 Chrome。运行完整测试 `npm run test:ts` 需要在 `/Applications` 安装 Google Chrome。

```bash
git clone https://github.com/Boulea7/agy-computer-use.git
cd agy-computer-use
npm ci
npm run build
```

> [提交 `45b91c8` 的构建记录](https://github.com/Boulea7/agy-computer-use/actions/runs/46279116100/job/141397026137)显示，Swift 编译器在原生桥接程序入口报出 `@main` 冲突。请确认构建成功后再接入客户端。发行包未包含文档时，可阅读[在线文档](https://github.com/Boulea7/agy-computer-use/tree/main/docs)。

1. **选择客户端**。AntiGravity 用户运行 `npm run install:agy`，插件会写入 `~/.gemini/config/plugins/agy-computer-use/`。其他 MCP 客户端以 stdio 启动 `node`，参数为仓库中 `dist/index.js` 的绝对路径。保留构建目录。
2. **按需授权**。在系统设置的「隐私与安全性」中，按提示为对应应用开启辅助功能。截图、缩放和 OCR 还需要录屏权限。
3. **可选的 Chrome 配对**。启动 MCP 服务，在 `chrome://extensions` 开启开发者模式，加载已解压的 [AGY Chrome Bridge](packages/chrome-extension/)。把下方的 ID 替换成扩展 ID，执行后在弹窗点击 **Auto-Pair**，确认显示 **Connected**。

```bash
npm run pair:chrome -- --extension-id YOUR_EXTENSION_ID
```

## 首次验证

运行 `npm run doctor`，检查 `swiftBinary.ok` 和 `replSelfTest.ok` 均为 `true`。如果 `macosPermissions.axTrusted` 为 `false`，请检查辅助功能权限。仅全局安装 AntiGravity 插件时才需要核对 `antigravityPlugin.installed`。

在客户端调用 `cua_status`，再把下面的代码传入 `cua_exec` 的 `code` 字段。结果包含窗口数量和浏览器连接状态，无需打开网页。

```js
emitText({ windows: (await desktop.listWindows()).length, backend: (await chrome.status()).backend })
```

使用扩展时，`backend` 应为 `extension`。`cdp` 表示直连浏览器，`disconnected` 表示未连接。

用 `cua_reset` 清空变量和差异缓存。调用 `cua_end_turn` 前，对需要保留的结果页调用 `tab.markDeliverable()`，需要人工接手的页面用 `tab.markHandoff()`。默认清理未标记的临时代理标签页。只连接受信任的客户端，分享轨迹前检查是否含有私人信息。

[安装与排错](docs/INSTALLATION.md) · [操作示例](docs/EXAMPLES.md) · [架构](docs/ARCHITECTURE.md) · [多客户端](docs/ANTIGRAVITY_SURFACES.md) · [模块索引](docs/PROJECT_INDEX.md) · [基准对比](docs/COMPARISON.md) · [调研报告](docs/RESEARCH_REPORT.md) · [变更日志](CHANGELOG.md) · [参与贡献](CONTRIBUTING.md) · [安全](SECURITY.md) · [隐私](PRIVACY.md) · [作者](AUTHORS.md)

## 本机实测 Benchmark（`npm run bench`）

> 实测环境：macOS 27.0.1 (`arm64`) · Node.js `v26.13.1` · Google Chrome 158（40 行交互式 SaaS 仪表盘夹具 + live Antigravity 窗口）

| 指标 | v0.3 基线 | **v0.8 实测** | 输出体积 / 估算 Token | 收益对比 |
|---|---:|---:|---:|---|
| macOS `desktop.listWindows()` (中位数) | 1.1 ms | **0.7 ms** | — | 并发 AX 标题回填 + 独立 `MacOSBridgeTransport` |
| macOS `desktop.getWindowState()` 首次 / 无变化 Diff | 22.4 / 12.9 ms | **7.4 / 7.5 ms** | 3,038 / **149 chars** | **提速 3.03x**（批量 AX IPC）；Diff 减 **95.1%** |
| macOS `ScreenCaptureKit` 截图 (`1440x810` JPEG) | 77.1 ms | **84.8 ms** | 240.5 KB | 仅需像素验证时按需触发 |
| **Apple Vision `desktop.ocr()` (fast)** | — | **93.9 ms** | **43 个文本项** | 本地识别 Canvas/自绘界面，免全屏视觉 Token |
| Chrome 158 原始 CDP AX JSON | 6.7 ms | 7.2 ms | 238,139 chars (~59.5k tokens) | 未裁剪原始树基线 |
| Chrome 158 裁剪紧凑 AX (`tab.ax.snapshot`) | 7.5 ms | 10.3 ms | 22,557 chars (~5.6k tokens) | 缩减 **90.5%** |
| **Chrome 158 仅交互控件 (`interactiveOnly: true`)** | — | **6.9 ms** | **4,062 chars (~1,016 tokens)** | 相比原始 CDP 缩减 **98.3%**（较精简树再降 **82.0%**） |
| Chrome 158 点击变更后 **增量 AX Diff** | 10.0 ms | **6.6 ms** | **468 chars (~117 tokens)** | 相比原始 CDP 缩减 **99.8%**（支持双端失效引用自愈） |
| **Chrome 158 语义检索 (`tab.find()`)** | — | **2.2 ms** | 1 条排序命中 | 穿透 Shadow DOM + 相关性排序 + 遮挡标注 |
| Chrome 158 `tab.content()` 正文 Markdown | 1.6 ms | **1.2 ms** | 971 chars (~243 tokens) | 自动剥离 `display:none`/离屏隐藏注入陷阱 |
| **Chrome 158 `tab.extract()` 结构化提取** | — | **0.9 ms** | 1 张表 × 40 行 | 确定性 JSON 提取表格、标题、表单与链接 |
| **5 步批量 `cua_exec` REPL 单轮执行** | 142.6 ms | **64.3 ms** | 1 次 MCP 调用 | **提速 2.22x (-54.9%)**（自适应静默 + `MutationObserver`） |

---

## 核心能力

### 1. macOS 原生桌面控制（`desktop.*` -> `AGY Computer Use.app`）
- **独立签名与分层传输**：封装为 `com.boulea7.agy-computer-use`（`LSUIElement: true`），`MacOSBridgeTransport` 独立承载常驻 IPC，支持 `desktop.getState()`、`desktop.getApp()`、多显示器 `listDisplays()` 与窗口调整 `setWindowFrame()` / `minimizeWindow()`。
- **AX Tree + Vision OCR + 双端自愈**：支持 `getWindowState({ interactiveOnly })`（兼容 `disableDiffing`）、`click` **失效引用单次自愈**、`listMenus` / `clickMenu`，以及本地 `Vision` 引擎 `ocr()` / `clickText()`（`en-US`、`zh-Hans`、`zh-Hant`、`ja-JP`）。
- **原生输入与人机安全共驾**：UTF-16 `CGEvent` 中文直输、`postToPid` 后台按键、`restoreCursor: true` 光标无感归位、220ms 橙色 **Click Ripple** 波纹、**Human Takeover Guard**（`USER_INTERRUPTED`）与全局 `Esc` 急停（`USER_ABORTED`）。

### 2. 真实 Chrome 控制（`chrome.*` -> MV3 扩展 / Direct CDP 双模）
- **保留真实登录态、会话分组与回合生命周期**：[AGY Chrome Bridge](packages/chrome-extension/manifest.json) 通过 `127.0.0.1:18792`（256-bit Token + **Native Messaging 自动配对** + 50s 心跳超时重连 + `chrome.nameSession` 标签组命名 + `{ active: false }` 后台建页）接管日常 Chrome；`endTurn(false)` 自动关闭未标记的临时 Agent 标签页、保留并释放 `markDeliverable()` / 用户标签页、保留 `markHandoff()` / `requestUserTakeover()` 交接页。
- **标签页 API**：`tab.ax.write()` 自动回显、`tab.ax.get()`、`paste()`、`selectText()`、`click`/`pressKey` `duration` 长按与失效引用自愈、`tab.find()`、`tab.locator`（`.last()`/`.filter({ hasText })`/`.innerText()`/`.isEnabled()`/`.selectOption()`/`.setChecked()`/`.dblclick()`/`.press()` + 4 象限 `elementFromPoint` 遮挡探测）、`tab.setViewport()`、`tab.url()`/`title()`/`waitForURL()`/`waitForLoadState()`、`tab.extract()`、`tab.webmcp()`、`tab.clipboard`、`tab.setInputFiles()`、`tab.frames()`、`tab.network()`、JS 弹窗与 Web SoM / `zoom`。

### 3. 安全闭环、离线轨迹回放、统一 CLI 与 Control Deck（`v0.8`）
- **4 级确认策略 + 防注入 + 域名策略 + `LoopGuard`**：内置 `help("confirmations")` / `docs.get(topic)` 专题手册；自动剥离并警告 Web/AX/OCR 提示注入；`policy.json` 通配符域名读写策略与敏感密码库隔离；`LoopGuard` 限制单轮 120 步并拦截连续失败/停滞。
- **离线 HTML 回放与统一 CLI (`agy-cua`)**：`trace.exportHtml()` 一键导出零外链可筛选 HTML 审计回放报告；新增 `agy-cua` CLI（`status` / `doctor` / `policy --init` / `traces` / `version` / `help`）。
- **交互式 Control Deck MCP App（`ui://agy-cua/control-deck.html`）**：实时展示 `chrome.sessionName`、标签 `origin`/`turnMark` 状态、**Safety & Guardrails** 护栏计数、多维度审计筛选与一键控制（**Toggle Guard** / **Export Trace** / **Hide HUD** / **Clear Abort** / **Release Tabs**）。详见 [ANTIGRAVITY_SURFACES.md](docs/ANTIGRAVITY_SURFACES.md)。

---

## 架构总览

```text
AntiGravity / Claude Code / Codex / Cursor / CLI (`agy-cua`)
  └── MCP stdio: agy_cua (cua_exec, cua_reset, cua_status, cua_end_turn + ui:// Control Deck)
        ├── Core: Persistent REPL + DocsCatalog + AXDiffStore (interactiveOnly) + Policy + Injection/LoopGuard + ActionLog + TraceRecorder
        ├── desktop.* -> MacOSBridgeTransport -> AGY Computer Use.app (Swift 6: AX + Vision OCR + MenuBar + Displays + SCK + CGEvent + Takeover Guard)
        └── chrome.*  -> WS Relay (18792 Primary/Peer) <-> AGY Chrome Bridge MV3 (nameSession + 50s heartbeat + tab-ax + tab-media + locators)
                      -> Direct CDP Fallback (127.0.0.1:9222 / DevToolsActivePort)
```

更多细节请参阅 [ARCHITECTURE.md](docs/ARCHITECTURE.md)。

---

### 其他 MCP 客户端接入

- **Claude Code**：`claude mcp add agy_cua -s user --transport stdio -- node /ABSOLUTE/PATH/TO/agy-computer-use/dist/index.js`
- **Codex CLI**：在 `~/.codex/config.toml` 增加 `[mcp_servers.agy_cua]` 指向 `node` 与 `dist/index.js`

详细步骤与排错见 [INSTALLATION.md](docs/INSTALLATION.md)。

---

## 贡献与社区

欢迎提交 Issue 或 Pull Request！请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)、[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)、[SECURITY.md](SECURITY.md) 与 [PRIVACY.md](PRIVACY.md)。

- 贡献者列表见 [AUTHORS.md](AUTHORS.md)。

## 许可证

基于 [MIT License](LICENSE) 开源。
