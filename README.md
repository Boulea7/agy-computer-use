# agy-computer-use

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Platform: macOS arm64](https://img.shields.io/badge/macOS-14.0%2B%20(arm64)-000000.svg)](native/macos-bridge/Package.swift)
[![Swift 6](https://img.shields.io/badge/Swift-6-F05138.svg)](native/macos-bridge/Package.swift)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](package.json)
[![Tests: 30 passed](https://img.shields.io/badge/tests-30%20passed-brightgreen.svg)](tests/)
[![CI](https://github.com/Boulea7/agy-computer-use/actions/workflows/ci.yml/badge.svg)](.github/workflows/ci.yml)

语言：[`English`](docs/README_EN.md) · [`繁體中文`](docs/README_ZH-TW.md) · [`日本語`](docs/README_JA.md)

> 100% 洁净室开源的 **macOS 原生桌面 + 真实 Chrome 浏览器 Computer Use 运行时** 与 **Google AntiGravity 深度适配插件**。
>
> 把 **OpenAI Codex 最新规范的持久 JS REPL（自动回显 `tab.ax.write()`、回合级标签清理、4 级确认策略、`help(topic)`）**、**Peekaboo / cua-driver 的 Swift 原生引擎 + Apple Vision OCR**、**Claude Code 的高分局部 `zoom`**、**`agent-browser` / `Midscene` 级防护与离线轨迹回放** 以及 **AntiGravity Control Deck（MCP App）** 融合进极简 **4 个模型工具** 中。

---

## 为什么做这个项目？

对比目前主流方案的真实差距：

- **AntiGravity 内置 `browser` 子代理**：只有隔离网页，**没有 macOS 桌面（Any-App）控制**；剥离 Cookie/Authorization 无法接管日常登录态；缺少持久 REPL 批处理、增量 AX Diff、Vision OCR、离线回放与高分 `zoom`。
- **开源单点工具（`Peekaboo`、`cua-driver`、`agent-browser`、`Stagehand`、`Midscene`）**：各自补全了局部 OS 或网页原语，但桌面与浏览器割裂，或缺少端到端防护闭环与统一状态面板。
- **`agy-computer-use` v0.8**：在统一 `cua_exec` 持久 JS REPL 内融合 `desktop.*`、`chrome.*`、`trace.*` 与 `docs.*`，对齐 Codex 原语（`nameSession`、`markDeliverable`/`markHandoff`、`tab.ax.get`/`write`/`paste`/`selectText`/`duration`、`desktop.getState`/`getApp`、`agy-cua` CLI），同时保留多层安全护栏、网页遮挡探测、`interactiveOnly` 压缩与 HTML 回放。

### 本机实测 Benchmark（`npm run bench`）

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
- **Codex + Playwright + Agent-Browser + WebMCP 级 Tab API**：`tab.ax.write()` 自动回显、`tab.ax.get()`、`paste()`、`selectText()`、`click`/`pressKey` `duration` 长按与失效引用自愈、`tab.find()`、`tab.locator`（`.last()`/`.filter({ hasText })`/`.innerText()`/`.isEnabled()`/`.selectOption()`/`.setChecked()`/`.dblclick()`/`.press()` + 4 象限 `elementFromPoint` 遮挡探测）、`tab.setViewport()`、`tab.url()`/`title()`/`waitForURL()`/`waitForLoadState()`、`tab.extract()`、`tab.webmcp()`、`tab.clipboard`、`tab.setInputFiles()`、`tab.frames()`、`tab.network()`、JS 弹窗与 Web SoM / `zoom`。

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

## 快速开始

```bash
# 1. 克隆并构建原生 Swift 桥接 + .app + TypeScript
git clone https://github.com/Boulea7/agy-computer-use.git
cd agy-computer-use
npm install
npm run build

# 2. 运行全量测试（包含真实无头 Chrome 158 端到端测试）
npm run test:ts

# 3. 安装为 AntiGravity 原生插件并自检
npm run install:agy
npm run doctor
```

<details>
<summary><strong>让本地 Agent 自动完成安装与检查</strong>（复制下方提示词给 AntiGravity / Claude Code / Codex）</summary>

```text
请帮我检查并安装本机 agy-computer-use 插件：
1. 检查前置环境：node >= 20、swift >= 5.10。
2. 在仓库目录运行 `npm install && npm run build && npm run test:ts` 确认 30 项测试全部通过。
3. 运行 `npm run install:agy` 将插件安装到 `~/.gemini/config/plugins/agy-computer-use/`（不要手动修改 `config.json`）。
4. 运行 `npm run doctor`，把检查结果（`swiftBinary`、`macosPermissions`、`antigravityPlugin`）贴给我。
5. 如果需要启用真实 Chrome 扩展自动配对，再指引我在 `chrome://extensions` 加载 `packages/chrome-extension/` 后执行 `npm run pair:chrome -- --extension-id <id>`。
```

</details>

### 启用 macOS TCC 权限与 Chrome 扩展（可选）

1. **macOS 系统权限**：在 **系统设置 -> 隐私与安全性** 中为宿主终端 / AntiGravity 授予 **辅助功能**（必需）及 **屏幕与系统音频录制**（仅截图/SoM/Zoom 需要）。
2. **Chrome 扩展免复制配对**：
   - Chrome 打开 `chrome://extensions` -> 开启**开发者模式** -> **加载已解压的扩展程序** -> 选择 [packages/chrome-extension](packages/chrome-extension/)；
   - 复制扩展弹窗显示的 32 位 Extension ID，运行：
     ```bash
     npm run pair:chrome -- --extension-id <your-extension-id>
     ```
   - 回到扩展弹窗点击 **Auto-Pair** 即可自动连接。

### 其他 MCP 客户端接入

- **Claude Code**：`claude mcp add agy_cua -s user --transport stdio -- node /ABSOLUTE/PATH/TO/agy-computer-use/dist/index.js`
- **Codex CLI**：在 `~/.codex/config.toml` 增加 `[mcp_servers.agy_cua]` 指向 `node` 与 `dist/index.js`

详细步骤与排错见 [INSTALLATION.md](docs/INSTALLATION.md)。

---

## 文档导航

| 文档 | 说明 |
|---|---|
| [docs/RESEARCH_REPORT.md](docs/RESEARCH_REPORT.md) | 2026 Computer Use 生态调研、Codex 底层拆解、11 系统对比与实测分析（中文） |
| [docs/COMPARISON.md](docs/COMPARISON.md) | 11-System Comparative Matrix & Reproducible Benchmarks (English) |
| [docs/PROJECT_INDEX.md](docs/PROJECT_INDEX.md) | 项目模块化分层索引、依赖 DAG 与代码清单 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System Architecture, Protocols & Security Boundaries (English) |
| [docs/INSTALLATION.md](docs/INSTALLATION.md) | Multi-Client Installation, TCC Permissions & Chrome Pairing Guide |
| [docs/ANTIGRAVITY_SURFACES.md](docs/ANTIGRAVITY_SURFACES.md) | AntiGravity App 2.0 / CLI (`agy`) / IDE / Python SDK 兼容与多端共存指南 |
| [docs/EXAMPLES.md](docs/EXAMPLES.md) | Complete `cua_exec` REPL Cookbook |
| [CHANGELOG.md](CHANGELOG.md) | 版本变更日志 (`v0.1.0` -> `v0.8.0`) |

---

## 路线图

- [x] **v0.1.0**：Swift 6 原生桥接、持久 JS REPL、增量 AX Diff、Chrome MV3 扩展、AntiGravity 插件与 `Stop` Hook
- [x] **v0.2.0**：独立签名 `AGY Computer Use.app`、AX 窗口标题回填、悬浮 HUD + `Esc` 急停、Chrome Locator/弹窗/SoM、Native Messaging 免复制配对、真实 Chrome 158 E2E
- [x] **v0.3.0**：macOS 菜单栏控制、`postToPid` 后台按键、Chrome 文件上传/脱敏网络监控/iframe/拖拽/元素截图、可复现 Benchmark、多语言文档与完整开源工程化
- [x] **v0.4.0**：AntiGravity App / CLI / IDE / SDK 四端对齐、Primary/Peer 18792 多路复用故障转移、`sockets/mcp-<pid>.sock` 隔离与 `cua_exec` 预加载
- [x] **v0.5.0**：模块化分层与桶式索引、单次 Mach IPC 批量 AX（提速 3.67x）、自适应 DOM 静默与 `MutationObserver` `waitFor`（5 步 REPL 提速 2.07x）
- [x] **v0.6.0**：本地 Apple Vision OCR (`ocr` / `clickText`)、多显示器 (`listDisplays`)、窗口调控、人机鼠标抢占保护 + Click Ripple、敏感应用政策、200 条操作审计日志、`tab.extract()` / `selectOption()` / `webmcp()`、失效引用自愈与交互式 Control Deck MCP App (`ui://agy-cua/control-deck.html`)
- [x] **v0.7.0**：隐藏网页/OCR 间接提示注入防护、域名读写策略、LoopGuard 死循环熔断、离线 HTML 轨迹回放 (`trace.exportHtml`)、`interactiveOnly` 树压缩（-98.3%）、网页遮挡探测、语义 `tab.find()`、`tab.setViewport()`、`restoreCursor` 光标恢复、安静后台建页、macOS 失效引用自愈与 Control Deck 安全驾驶舱升级
- [x] **v0.8.0**：Codex `26.1120` 深度对齐与架构重构 — 内置 `help(topic)`/`docs` 与 4 级确认规范、`tab.ax.write()` 自动回显与 `get`/`paste`/`selectText`/长按 `duration`、回合级标签自动清理（`markDeliverable`/`markHandoff`/`nameSession`）、扩展 50s 心跳重连与无 `innerHTML` 弹窗、`desktop.getState()`/`getApp()`、`BridgeTransport`/`tab-ax`/`tab-media` 模块拆分及统一 `agy-cua` CLI

---

## 贡献与社区

欢迎提交 Issue 或 Pull Request！请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)、[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)、[SECURITY.md](SECURITY.md) 与 [PRIVACY.md](PRIVACY.md)。

- 贡献者列表见 [AUTHORS.md](AUTHORS.md)。

## 许可证

基于 [MIT License](LICENSE) 开源。
