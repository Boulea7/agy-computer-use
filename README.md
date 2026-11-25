# agy-computer-use

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Platform: macOS arm64](https://img.shields.io/badge/macOS-14.0%2B%20(arm64)-000000.svg)](native/macos-bridge/Package.swift)
[![Swift 6](https://img.shields.io/badge/Swift-6-F05138.svg)](native/macos-bridge/Package.swift)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](package.json)
[![Tests: 20 passed](https://img.shields.io/badge/tests-20%20passed-brightgreen.svg)](tests/)
[![CI](https://github.com/Boulea7/agy-computer-use/actions/workflows/ci.yml/badge.svg)](.github/workflows/ci.yml)

语言：[`English`](docs/README_EN.md) · [`繁體中文`](docs/README_ZH-TW.md) · [`日本語`](docs/README_JA.md)

> 100% 洁净室开源的 **macOS 原生桌面 + 真实 Chrome 浏览器 Computer Use 运行时** 与 **Google AntiGravity 深度适配插件**。
>
> 把 **OpenAI Codex 的持久 JS REPL 与增量 AX Diff**、**Peekaboo / cua-driver 的 Swift 原生引擎**、**Claude Code 的高分局部 `zoom`** 以及 **真实 Chrome 登录态接管** 融合进仅 **4 个 MCP 工具** 中。

---

## 为什么做这个项目？

对比目前主流方案的真实差距：

- **AntiGravity 内置 `browser` 子代理**：只有隔离网页，**没有 macOS 桌面（Any-App）控制**；剥离 Cookie/Authorization 无法接管日常登录态；缺少持久 REPL 批处理、增量 AX Diff 与高分 `zoom`。
- **开源单点工具（`Peekaboo`、`cua-driver`、`playwright-mcp`）**：底层原语已达 Codex 的 85%~90%，但桌面与浏览器割裂，暴露数十个离散工具导致往返延迟与上下文膨胀。
- **`agy-computer-use` v0.3**：在统一 `cua_exec` 持久 JS REPL 内同时暴露 `desktop.*` 与 `chrome.*`，让编码 Agent 一轮调用即可完成多步操作、增量感知与视觉按需裁剪。

### 本机实测 Benchmark（`npm run bench`）

> 实测环境：macOS 27.0.1 (`arm64`) · Node.js `v26.13.1` · Google Chrome 158（40 行交互式 SaaS 仪表盘夹具）

| 指标 | v0.3 基线 | **v0.5 优化后** | 输出体积 / 估算 Token | 收益对比 |
|---|---:|---:|---:|---|
| macOS `desktop.listWindows()` (中位数) | 1.1 ms | **0.8 ms** | — | 并发 AX 标题回填 + 热常驻守护进程 |
| macOS `desktop.getWindowState()` 首次 / 无变化 Diff | 22.4 / 12.9 ms | **6.1 / 5.6 ms** | 2,606 / **148 chars** | **耗时降 72.8%**（批量 AX IPC）；Diff 减 **94.3%** |
| macOS `ScreenCaptureKit` 截图 (`1440x810` JPEG) | 77.1 ms | **76.9 ms** | 171.8 KB | 仅需像素验证时按需触发 |
| Chrome 158 原始 CDP AX JSON | 6.7 ms | 7.1 ms | 238,139 chars (~59.5k tokens) | 未裁剪原始树基线 |
| Chrome 158 裁剪紧凑 AX (`tab.ax.snapshot`) | 7.5 ms | 8.2 ms | 22,557 chars (~5.6k tokens) | 缩减 **90.5%** |
| Chrome 158 点击变更后 **增量 AX Diff** | 10.0 ms | **7.6 ms** | **468 chars (~117 tokens)** | 相比原始 CDP 缩减 **99.8%**（稳定 `eN` 引用不漂移） |
| Chrome 158 `tab.content()` 正文 Markdown | 1.6 ms | **1.5 ms** | 971 chars (~243 tokens) | 阅读/检索场景最优文本压缩 |
| **5 步批量 `cua_exec` REPL 单轮执行** | 142.6 ms | **69.0 ms** | 1 次 MCP 调用 | **提速 2.07x (-51.6%)**（自适应静默 + `MutationObserver`） |

---

## 核心能力

### 1. macOS 原生桌面控制（`desktop.*` -> `AGY Computer Use.app`）
- **独立签名权限载体**：封装为 `com.boulea7.agy-computer-use`（`LSUIElement: true`），稳定承接 macOS 辅助功能与屏幕录制 TCC 权限。
- **AX Tree + 菜单栏 + 快照强绑定**：支持 `listApps`、`listWindows`（即使未开录屏也能通过 AX 回填真实窗口标题）、`getWindowState`、`listMenus` / `clickMenu`（穿透 `AXMenu` 并屏蔽系统 Apple 菜单）、`snapshotId` 校验点击/赋值。
- **原生输入与后台按键**：UTF-16 `CGEvent` 中文直输（不污染剪贴板）、快捷键、拖拽、滚轮，以及可选 `background: true` 的 `CGEvent.postToPid` 后台按键。
- **视觉按需增强**：`ScreenCaptureKit` 硬件截图 + `annotate: true` Set-of-Mark 标注 + 2x `zoom(rect)` 局部放大 + 非抢占式悬浮 HUD 与全局 `Esc` 急停。

### 2. 真实 Chrome 控制（`chrome.*` -> MV3 扩展 / Direct CDP 双模）
- **保留真实登录态**：[AGY Chrome Bridge](packages/chrome-extension/manifest.json) 通过本地 `127.0.0.1:18792` 256-bit Token WebSocket + **Native Messaging 免复制自动配对**接管日常 Chrome；支持无扩展 `DevToolsActivePort` / `--remote-debugging-port` CDP 兜底。
- **Fail-Closed 标签认领**：`chrome.user.claimTab(tab)` 强校验 `tabId + title + url`，并拦截 `chrome://`、`chrome-extension://`、`devtools://`、系统 `file://` 等高危地址。
- **Codex + Playwright 级 Tab API**：`tab.ax.snapshot()` / `tab.ax.write()`、`tab.locator` / `getByRole` / `getByText` / `getByLabel`（穿透 Shadow DOM + `isTrusted: true` 点击 + 元素截图）、`tab.waitFor()`、`tab.content()`、`tab.setInputFiles()`（阻断 `.ssh`/`.aws`/系统目录上传）、`tab.frames()` / `evalInFrame()`、`tab.network()`（脱敏 URL 密钥且不存 Cookie/Auth 头）、`tab.getDialog()` / `handleDialog()`、`tab.drag()` 与网页 SoM / `zoom`。

### 3. AntiGravity 全端深度适配（App / CLI / IDE / SDK）
- 打包完整 [antigravity-plugin](antigravity-plugin/plugin.json)（已通过 `agy plugin validate --strict` 零警告校验）：`mcp_config.json`（开启 `cua_exec`/`cua_status` `eager` 预加载消除首轮读 Schema 往返）、`Stop` Hook（[on-stop.sh](antigravity-plugin/hooks/on-stop.sh)）、[AGENTS.md](antigravity-plugin/rules/AGENTS.md)、[SKILL.md](antigravity-plugin/skills/agy-computer-use/SKILL.md) 与 [cua-operator](antigravity-plugin/agents/cua-operator.md)（支持子代理委派与 `agy --agent cua-operator`）。
- **多端并发共存不冲突**：Chrome Relay 自动以 **Primary / Peer** 多路复用 `127.0.0.1:18792`（主端关闭自动无感故障转移），IPC 控制面按 `sockets/mcp-<pid>.sock` 隔离，自带极简 GUI `PATH` 兼容启动器（[launch-mcp.sh](antigravity-plugin/scripts/launch-mcp.sh)）。详见 [ANTIGRAVITY_SURFACES.md](docs/ANTIGRAVITY_SURFACES.md)。

---

## 架构总览

```text
AntiGravity / Claude Code / Codex / Cursor
  └── MCP stdio: agy_cua (cua_exec, cua_reset, cua_status, cua_end_turn)
        ├── Persistent Node VM REPL (acorn AST 持久化变量) + 稳定引用 AXDiffStore
        ├── desktop.* -> AGY Computer Use.app (Swift 6: AX + MenuBar + ScreenCaptureKit + CGEvent + HUD/Esc)
        └── chrome.*  -> WS Relay (127.0.0.1:18792) <-> AGY Chrome Bridge MV3 (+ Native Messaging 自动配对)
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
2. 在仓库目录运行 `npm install && npm run build && npm run test:ts` 确认 17 项测试全部通过。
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
| [CHANGELOG.md](CHANGELOG.md) | 版本变更日志 (`v0.1.0` -> `v0.3.0`) |

---

## 路线图

- [x] **v0.1.0**：Swift 6 原生桥接、持久 JS REPL、增量 AX Diff、Chrome MV3 扩展、AntiGravity 插件与 `Stop` Hook
- [x] **v0.2.0**：独立签名 `AGY Computer Use.app`、AX 窗口标题回填、悬浮 HUD + `Esc` 急停、Chrome Locator/弹窗/SoM、Native Messaging 免复制配对、真实 Chrome 158 E2E
- [x] **v0.3.0**：macOS 菜单栏控制、`postToPid` 后台按键、Chrome 文件上传/脱敏网络监控/iframe/拖拽/元素截图、可复现 Benchmark、多语言文档与完整开源工程化
- [ ] **v0.4.0**：多显示器坐标自动校准、桌面端增量局部录制与可视化回放

---

## 贡献与社区

欢迎提交 Issue 或 Pull Request！请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)、[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)、[SECURITY.md](SECURITY.md) 与 [PRIVACY.md](PRIVACY.md)。

- 贡献者列表见 [AUTHORS.md](AUTHORS.md)。

## 许可证

基于 [MIT License](LICENSE) 开源。
