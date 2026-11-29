# Computer Use 技术生态深度调研与 AntiGravity 深度适配报告

> 调研日期：2026-11-25｜实测环境：macOS 27.0.1 (arm64) / Swift 6.4.2 / OpenAI Codex CLI 0.172.0 / ChatGPT Desktop 26.1120.41243 / Google AntiGravity 2.0

---

## 一、开源与社区 Computer Use 生态演进（GitHub / HN / Reddit / V2EX / Linux.do）

过去两年，AI Agent 操控桌面与浏览器的方案经历了清晰的**三代演进**：

| 代际 | 核心范式 | 典型项目 / 产品 | 优势 | 瓶颈 |
|---|---|---|---|---|
| **第一代** | 纯视觉像素循环 (`screenshot -> 坐标点按 -> screenshot`) | 早期 Anthropic Computer Use API (2024)、各类 VNC/Docker 桌面容器 | 通用性强，无需依赖控件树 | 延迟高（2~4s/轮）、"OCR Token 税"高、Retina DPI 缩放易偏移、易抢占用户焦点 |
| **第二代** | 原生 **AXTree + ScreenCaptureKit + CLI/MCP** | `steipete/Peekaboo`、`trycua/cua` (`cua-driver`)、`CursorTouch/MacOS-MCP`、`mediar-ai/mcp-server-macos-use`、`QwenLM/open-computer-use`、`vercel-labs/agent-browser` / `agent-desktop` | 50ms 级结构化控件读取、不依赖 OCR、支持 SoM 标注与窗口级无焦点截屏 | 多步操作仍需多次 LLM 往返；无状态工具易产生“陈旧元素索引”错点；MCP 工具数过多导致上下文膨胀 |
| **第三代** | **持久化 Code-Mode JS REPL + 增量 AX Diff + 真实浏览器插件接管** | OpenAI Codex (`unified-computer-use` + `chrome`)、以及开源中继层 (`amontlabs/lcu`、`BrowserMCP/mcp`、`playwright-mcp --extension`、`open-claude-in-chrome`) | 单轮 REPL 批量编排（降 3~5x 延迟）、增量 Diff 降 Token、直接复用本机真实浏览器登录态与 Cookie | 架构耦合度高，生态碎片化（原生桌面与浏览器往往分属不同工具链） |

### 1.1 桌面端原生开源代表项目对比

1. **`steipete/Peekaboo`（OpenClaw 生态）**
   - **技术栈**：Swift 6 原生核心 + Node/TS 包装；深度使用 macOS `ScreenCaptureKit`、`AXUIElement`、`CGEvent`。
   - **亮点**：提出 `see --annotate`（返回截图 + 紧凑 UI 树与不透明元素 ID 如 `B1`、`T1`）再 `click --on B1`；从早期的重 MCP 转向 **"CLI-first, MCP-optional"**，并集成 `Tachikoma` 本地/云端视觉路由器；严格校验目标 PID/Bundle ID 防止输入串窗。
2. **`trycua/cua`（`cua-driver`）**
   - **技术栈**：Rust 跨平台核心（macOS / Linux / Windows）+ 独立权限载体 `CuaDriver.app`（`com.trycua.driver`）+ `Lume` macOS VM 沙箱。
   - **亮点**：**`capture_id` 快照强绑定**——所有点击坐标和元素操作必须携带对应的 `capture_id`，窗口界面变更后拒绝陈旧坐标；将 TCC 权限收口到独立守护 App Bundle，避免继承终端权限导致失控。
3. **`CursorTouch/MacOS-MCP`、`mediar-ai/mcp-server-macos-use`、`QwenLM/open-computer-use`**
   - 聚焦通过 macOS Accessibility API 导出 JSON 树与键鼠模拟。部分项目（如 `macos-use` / `open-computer-use`）尝试在输入冲突时加入 `InputGuard` 遮罩和 `Esc` 急停热键，或使用 `postToPid` 向后台进程派发事件。
4. **`vercel-labs/agent-browser` 与 `agent-desktop`**
   - 用 Rust 实现极致轻量的 **Snapshot + Refs (`@e1`, `@e2`)** 机制，专为 Terminal Coding Agent 设计，解决传统无障碍树过于冗长的问题。

### 1.2 真实 Chrome 控制开源代表项目对比

社区普遍意识到：**另起无头浏览器（Headless Playwright）最大的问题不是 API，而是没有用户的真实登录态（SSO / 2FA / Passkey / Cookie）且极易触发反爬风控**。因此 2025~2026 年主流开源浏览器控制全部转向 **“本地代理 + Chrome 扩展 (`chrome.debugger` CDP) 接管当前 Profile”**：

- **`microsoft/playwright-mcp`（搭配 Chrome Extension）**：微软官方维护，通过扩展挂接真实 Chrome 标签页，对外提供结构化 Accessibility Snapshot 与完整 Playwright Locator 能力。
- **`ChromeDevTools/chrome-devtools-mcp`**：聚焦开发者调试（Console、Network Trace、Performance Audit、DOM Evaluate），偏向“开发排错”而非用户日常标签页接管。
- **`BrowserMCP/mcp`**：典型的 **MCP Server (stdio) -> Local WS Relay -> MV3 Chrome Extension -> `chrome.debugger`** 架构，直接操控用户现有浏览器标签页。
- **`anomalyco/browser-control`**：引入 **本地 127.0.0.1 配对校验** 与 **Human-in-the-Loop（2FA/登录交还人工）** 机制。
- **`noemica-io/open-claude-in-chrome`**：社区对 Anthropic 官方“Claude in Chrome”的洁净室开源复刻，保留同名工具接口的同时移除了官方的域名拦截白/黑名单限制。

---

## 二、OpenAI Codex Computer Use 与 Chrome 插件底层机制拆解（本机实证）

通过对本机已安装的 `codex-cli 0.172.0` 与捆绑插件（`~/.codex/plugins/cache/openai-bundled/`、`~/.codex/computer-use/`、`/Applications/ChatGPT.app/Contents/Resources/cua_node/`）进行只读架构分析，确认 Codex 当前并非“单一视觉模型循环”，而是一套**四插件协同 + 统一持久化 JS REPL + 原生守护进程**的工程架构：

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    Codex Agent Loop + Lifecycle Hooks                   │
│  (Stop / Interrupt / SubagentStop -> 自动触发 cua_repl.turn_ended)       │
└──────────────────────────────────┬──────────────────────────────────────┘
                                   │ MCP (stdio), 仅暴露 3 个工具:
                                   │ js / js_reset / turn_ended
┌──────────────────────────────────▼──────────────────────────────────────┐
│            unified-computer-use -> cua_repl (node_repl)                 │
│     持久化 Node VM 上下文 + @oai/sky/service + @oai/browser-desktop     │
├─────────────────────────────────┬───────────────────────────────────────┤
│  macOS 原生桌面控制面             │  浏览器控制面                         │
│  `computer-use` + `@oai/sky`    │  `chrome` + `browser` 插件            │
│  -> Codex Computer Use.app      │  -> Native Messaging Host             │
│     (`SkyComputerUseService`)   │     (`com.openai.codexextension`)     │
│  -> `SkyComputerUseClient.app`  │  -> Chrome 扩展 / Built-in IAB        │
│  -> `CUALockScreenGuardian.app` │                                       │
└─────────────────────────────────┴───────────────────────────────────────┘
```

### 2.1 Codex 实现的四大核心优势

1. **极简工具面 + 持久化 JS REPL (`cua_repl`)**
   - 传统 Computer Use MCP 会暴露 20~50 个独立工具，每次调用都要经过 LLM 一轮思考与序列化。
   - Codex 的 `unified-computer-use` 只暴露 **`js`、`js_reset`、`turn_ended`** 3 个工具，但将完整 API 注入持久化 JS REPL。Agent 可在**一次 `js` 调用内**完成：`const tabs = await chrome.user.openTabs(); const tab = await chrome.user.claimTab(tabs[0]); await tab.ax.click(42); await tab.ax.setValue(43, "..."); await tab.ax.write();`——不仅把 5~8 次往返压缩成 1 次，而且所有 `const/let` 句柄在后续 Turn 中持续有效。
2. **AX 树优先 + 增量 Diff (`tab.ax.write()`)**
   - Chrome 与桌面端都把 Accessibility 树作为默认观察手段，并且**自动对比上一次快照，只输出增删改的增量 Diff**。只有当 AX 树缺失信息时，才显式请求 `tab.ax.write("screenshot")` 或 `"both"`，大幅削减上下文膨胀。
3. **浏览器控制分层 API（`docs/api.json`）**
   - `Tab` 对象同时提供：`ax`（高频低耗文本交互）、`playwright`（适合长表单与重复批量操作）、`dom_cua` / `cua`（坐标/DOM 兜底）、`content`（直接导出正文/GSuite/YouTube 字幕）、`dev`（Console/Network 日志）、`clipboard`。
4. **安全与生命周期收尾**
   - **Fail-Closed 标签认领**：`browser.user.claimTab(tab)` 强制校验来自 `openTabs()` 的完整快照（`providerTabId + title + url`），避免 Chrome 重启后数字 `tabId` 复用导致的误操作。
   - **Hook 自动收尾**：插件的 `hooks.json` 在 `Stop`、`Interrupt`、`SubagentStop` 时自动触发 `turn_ended` 清理占用锁、提示浮窗（`"ChatGPT is using your computer / Esc to cancel"`）与状态。

### 2.2 社区反馈的 Codex 现存痛点

结合 GitHub Issues、Reddit (`r/codex`) 与中文论坛（Linux.do / V2EX）的反馈：
- **跨平台包缓存脆弱**：Windows MSIX 下经常出现 `node-repl-missing`、`missingHelperPath` 与 Native Messaging 注册表断连（衍生出 `zhanyuyue7-dotcom/codex-computer-use`、`YOIMIYA66/codex-browser-use-fix` 等修复工具）。
- **Chrome 扩展状态假死**：弹窗显示 `Connected`，但 `browser.user.openTabs()` 超时；非标准 Chromium 浏览器（如 Arc）因 `tabGroups` API 差异易失败。
- **Surface 策略退化**：部分环境中 `CUA_REPL_ENABLED_SURFACES` 退化为只剩 `"browser"`，导致无法激活 `Sky` 桌面原生控制。

---

## 三、Codex 分化插件、复刻项目与效果差距评估

### 3.1 现有分化 / 替代项目矩阵

| 类别 | 项目 | 实现路径 | 与 Codex 效果接近度 | 核心短板 |
|---|---|---|---|---|
| **Codex 运行时劫持** | `amontlabs/lcu`、`songkeys/claude-codex-computer-use` | 通过 MCP/Harness 适配器直接调用本机安装的 ChatGPT/Codex 桌面端 `Sky` 运行时 | **95%+**（本质复用同一底层二进制） | 强依赖本机闭源 ChatGPT.app，非独立开源实现，随官方升级易失效 |
| **独立开源桌面控制** | `steipete/Peekaboo`、`trycua/cua` (`cua-driver`)、`iFurySt/open-computer-use` | Swift / Rust 原生 AX + `ScreenCaptureKit` + `CGEvent`，暴露 CLI 或 30~50 个独立 MCP 工具 | **原子能力 85%~90%** | 原生缺少持久 JS REPL 批处理与增量 AX Diff，多步执行时 LLM 往返延迟显著高于 Codex |
| **独立开源 Chrome 接管** | `microsoft/playwright-mcp --extension`、`BrowserMCP/mcp`、`anomalyco/browser-control`、`noemica-io/open-claude-in-chrome` | MV3 扩展 (`chrome.debugger`) + 本地 WS/Native Host + Playwright/MCP | **浏览器能力 85%~92%** | 工具粒度偏碎（缺 REPL 批处理），且与 macOS 桌面应用控制割裂 |

### 3.2 为什么单点工具组合仍感觉“不如 Codex 顺手”？

决定最终 10%~15% 体验差距的并非底层系统调用（macOS 的 `AXUIElement` / `ScreenCaptureKit` / `CGEvent` 和 Chrome 的 `chrome.debugger` 都是公开标准 API），而是**上层编排粘合层**：
1. 缺少**持久 JS REPL** 导致每次动作都要多付出一轮模型推理延迟；
2. 缺少**统一 AX Diff 引擎**导致大页面或原生 App 每次快照塞入数千 Token 重复控件树；
3. 缺少 **Snapshot-Bound（防漂移校验）** 导致并发或界面动态变化时点错位置；
4. 缺少 **Agent 生命周期 Hook 与 Subagent 上下文隔离**。

---

## 四、AntiGravity 内置 Computer Use 弱点诊断与可复用设计

### 4.1 为什么 AntiGravity 内置体验不如 Codex 与 Claude Code？

1. **只有浏览器沙箱，没有 macOS 桌面（Any-App）控制面**：AntiGravity 内置 `browser` 子代理无法感知和操控 Finder、系统设置、Xcode、微信、企业内部桌面客户端等非浏览器应用。
2. **网络与凭据剥离导致日常网页难接管**：官方安全边界默认剥离 Cookie / Authorization / OAuth Token，且使用隔离上下文而非你本机日常已登录的 Chrome 会话。
3. **缺少 Codex 式的持久化 REPL 批处理 + AX 增量 Diff**：单次交互粒度过细，缺少增量结构化 DOM/AX 差分文本。
4. **缺少 Claude Code 式的 `zoom` 高分局部放大**：面对 Retina 高分屏密集 UI 或小图标时，纯整屏缩略图极易出现视觉误判。
5. **视觉循环污染主上下文**：截图类交互若直接在主对话执行，会迅速耗尽上下文预算。

### 4.2 可直接复用的成熟工程模式

我们在洁净室复刻项目 **`agy-computer-use`** 中，将上述各家最优方案整合进统一插件：

| 来源 | 复用的核心设计 | 在 `agy-computer-use` 中的落地 |
|---|---|---|
| **OpenAI Codex** | 极简工具面 + 持久 JS REPL + 增量 AX Diff + Fail-Closed 标签认领 + `Stop` Hook 收尾 | `src/core/repl.ts`（`acorn` AST 重写支持 `const/let` 跨轮持久化与 `top-level await`）、`src/core/ax-diff.ts`、`cua_exec`/`cua_reset`/`cua_status`/`cua_end_turn`、`hooks/on-stop.sh` |
| **Peekaboo / cua-driver** | Swift 原生 `ScreenCaptureKit` + `AXUIElement` + `CGEvent` 守护进程 + `snapshotId` 强绑定 + SoM 标注 | `native/macos-bridge/` 编译为独立 arm64 二进制 `agy-macos-bridge`，支持 `serve` 长驻 NDJSON RPC 与 `e1..eN` 标注覆盖 |
| **Claude Code** | `zoom(rect)` 高 DPI 局部裁剪 + Subagent 隔离重视觉上下文 | `CaptureEngine.zoom` / `tab.zoom`（2x 高分裁剪）+ `antigravity-plugin/agents/cua-operator.md` |
| **BrowserMCP / anomalyco** | MV3 `chrome.debugger` 扩展 + 纯本地 `127.0.0.1` Token 配对 + Direct CDP 兜底 | `packages/chrome-extension/` + `src/chrome/relay-server.ts` + `src/chrome/cdp-client.ts` |

---

## 五、AntiGravity 深度适配架构（`agy-computer-use`）

```text
Google AntiGravity (Rules + Skill + Stop Hook + `cua-operator` Subagent)
   │
   ├── MCP (stdio): `agy_cua` (`cua_exec` / `cua_reset` / `cua_status` / `cua_end_turn`)
   │      ├── Persistent Node VM REPL (`acorn` AST 持久化变量 + 自动回传 JPEG Image Content)
   │      ├── Unified `AXDiffStore` (裁剪冗余容器 + `e1..eN` Refs + 增量 Diff)
   │      │
   │      ├── [desktop.*] -> `agy-macos-bridge serve` (Swift 6 arm64)
   │      │      ├── `AXUIElement` 树采集 + `snapshotId` 强校验点击/赋值
   │      │      ├── `ScreenCaptureKit` 窗口/屏幕截图 + SoM 标注 + 2x `zoom()`
   │      │      └── `CGEvent` 鼠键模拟（支持 UTF-16 中文直输，不污染剪贴板）
   │      │
   │      └── [chrome.*] -> `ChromeBrowserClient`
   │             ├── 模式 A：本地 `127.0.0.1:18792` WS Relay <-> `AGY Chrome Bridge` MV3 扩展
   │             └── 模式 B：Direct CDP (`127.0.0.1:9222`) 无扩展兜底
   │
   └── Unix IPC Socket (`~/.config/agy-computer-use/control.sock`)
          └── AntiGravity `Stop` Hook (`hooks/on-stop.sh`) -> 结束回合自动清理状态与扩展角标
```

### 快速启用步骤

1. **构建与自检**：
   ```bash
   npm install
   npm run build
   npm test
   npm run install:agy
   npm run doctor -- --show-token
   ```
2. **macOS 系统权限**：
   - 在 **系统设置 -> 隐私与安全性 -> 辅助功能** 中授权你的终端 / AntiGravity。
   - 如需桌面截图、SoM 标注与 `zoom()` 局部放大，在 **屏幕与系统音频录制** 中授权同一宿主应用（未授权时 AX 文本操控仍可独立正常工作）。
3. **加载 Chrome 控制扩展（可选，用于接管真实已登录 Chrome）**：
   - Chrome 打开 `chrome://extensions` -> 开启**开发者模式** -> **加载已解压的扩展程序** -> 选择仓库下的 `packages/chrome-extension/`。
   - 点击扩展图标，填入端口 `18792` 与 `npm run doctor -- --show-token` 输出的配对 Token，点击 **Save & Connect** 即可实时接入。


---

## 六、v0.2 深度能力补齐（缩小最后一公里体验差距）

在 v0.1 打通基础双端架构后，v0.2 重点补齐了与 Codex / Claude Code 体感差距最大的 6 项工程能力：

1. **独立签名权限载体 `AGY Computer Use.app`（`com.boulea7.agy-computer-use`）**
   - 通过 `scripts/build-app-bundle.sh` 将 Swift 6 原生桥接封装为 `LSUIElement` 后台应用并做稳定 Identifier 签名（配合原子替换 `mv` 保证 arm64 APFS inode 代码签名缓存不冲突），避免每次重编或更换终端丢失 macOS TCC 授权。
2. **无录屏权限下的 AX 窗口标题补全**
   - macOS 14+/27 在未授予屏幕录制权限时会隐去 `CGWindowListCopyWindowInfo` 的窗口标题；v0.2 通过 `AXUIElementSetMessagingTimeout`（150ms 保护）按常规 GUI 应用匹配 `AXWindow` 位置尺寸并回填真实标题。
3. **非抢占式桌面悬浮 HUD 与全局 `Esc` 急停**
   - `HUDController.swift` 提供顶栏半透明状态胶囊（`desktop.showHud()` / `desktop.hideHud()`）与跨空间全局 `Esc` 监听，输入阶段实时检查 `AbortState` 并在触发后抛出 `USER_ABORTED`，由 `Stop` Hook 自动隐藏浮窗。
4. **Playwright 风格 Locator 与网页高阶能力（零 Playwright 二进制依赖）**
   - 新增 `src/chrome/locators.ts`：支持 `tab.locator`、`tab.getByRole`、`tab.getByText`、`tab.getByLabel`、`tab.getByPlaceholder`、`tab.getByTestId`、Shadow DOM 穿透及真实 CDP `Input.dispatchMouseEvent` 点击。
   - 补齐 `tab.ax.write("state" | "screenshot" | "both")`、动作后智能稳定等待、`tab.waitFor`、`desktop.waitFor`、`tab.content()` Markdown 正文抽取、JS 弹窗跟踪与处理（`tab.getDialog()` / `tab.handleDialog()`）、网页版 Set-of-Mark 标注（`tab.screenshot({ annotate: true })`）及 `DevToolsActivePort` 自动发现。
5. **Chrome Native Messaging 免复制配对**
   - 新增 `src/chrome/native-host.ts` 与 `npm run pair:chrome -- --extension-id <id>`，自动注册独立 Native Host 清单 `com.boulea7.agy_chrome_bridge.json`（不触碰 Codex 原有 `com.openai.codexextension.json`），扩展端弹窗支持一键 **Auto-Pair**。
6. **真实无头 Google Chrome 158 端到端集成测试**
   - 新增 `tests/chrome-cdp-real.test.ts` 与 `tests/native-host.test.ts`，在隔离临时 Profile 中启动真实 Chrome 158 验证 AX Diff、Shadow DOM Locator、Markdown 抽取、Web SoM 标注清理、2x `zoom` 与 `window.confirm` 弹窗处理全链路。


---

## 七、学术基准洞察、11 系统深度对比与实测 Benchmark（v0.3）

### 7.1 权威 Benchmark 结论对工程架构的启示

综合 **OSWorld / OSWorld-Pro**（跨应用桌面长链路）、**OSWorld-Human**（延迟与人类耗时对比）、**ScreenSpot-Pro**（4K 专业软件小图标定位）以及 **Cua-Bench**（多主题/多分辨率声明式环境）：

1. **纯像素截图的“高分辨率坍塌”与“延迟税”**
   - 在 ScreenSpot-Pro 等 4K 高分专业界面测试中，纯截图坐标点击极易受缩放噪声与微小按钮尺寸影响；而引入 **Accessibility Tree / DOM 文本结构** 后，元素定位准确率大幅跃升，并能用确定性引用直接点击。
   - **OSWorld-Human** 实测揭示了另一个关键瓶颈：**端到端延迟**——人类几分钟完成的任务，纯 GUI 视觉循环 Agent 常因往返思考与视觉 Token 膨胀耗时拉长至 1.4x~2.7x 步数与十余分钟。
2. **Code-Mode 批处理 + 混合感知是最优解**
   - 能走结构化文本（AX Tree / Markdown / Locator）就绝不传整屏像素；必须看画面时用 **SoM 标注（`annotate`）+ 2x 局部 `zoom(rect)`** 解决 ScreenSpot-Pro 式精细定位痛点；必须连续多步操作时用 **持久化 JS REPL** 在单轮执行内完成 `填充 -> 点击 -> 等待 -> 增量 Diff -> 校验`。

### 7.2 11 套主流 Computer Use / Browser 方案深度对比

| 系统 / 项目 | 桌面控制面 | 真实 Chrome 登录态 | 持久 JS REPL 批处理 | 增量 AX Diff | 高分局部 Zoom | 菜单栏 / 后台按键 | 权限与运行依赖 |
|---|---|---|---|---|---|---|---|
| **OpenAI Codex (`unified-computer-use` + `chrome`)** | ✅ (`SkyComputerUseService`) | ✅ (Native Messaging 扩展) | ✅ (`cua_repl` 3 工具) | ✅ (`tab.ax.write`) | ❌（偏全窗截图） | ✅ / 部分支持 | 闭源，强依赖 ChatGPT 桌面端 |
| **Claude Code (`computer_use` + Claude in Chrome)** | ✅ (macOS Preview) | ⚠️ 官方扩展有域名限制 | ❌（单步/Turn Batch） | ❌ | ✅ (`zoom` 工具) | 基础快捷键 | 闭源，依赖 Claude Desktop/CLI |
| **AntiGravity 内置 (`browser` 子代理)** | ❌ | ❌（默认剥离 Cookie/Auth） | ❌ | ❌ | ❌ | ❌ | 内置隔离浏览器 |
| **`steipete/Peekaboo`** | ✅ (Swift 6 + SCK + AX) | ❌（仅桌面层） | ❌（CLI-first） | ❌ | ❌（支持 `see --annotate`） | ✅ | 开源 MIT，macOS 15+ |
| **`trycua/cua` (`cua-driver`)** | ✅ (Rust 跨平台) | ❌（主要配 VM/Lume） | ❌（~50 MCP 工具） | ❌ | ❌ | 窗口级 | 开源，跨 OS |
| **`amontlabs/lcu`** | ✅（借壳 Codex 运行时） | ❌ | ⚠️ 视 Harness 而定 | ⚠️ 复用运行时 | ❌ | ⚠️ 复用运行时 | 开源，强依赖本机 ChatGPT.app |
| **`microsoft/playwright-mcp` (Extension)** | ❌ | ✅（Playwright 扩展） | ❌（离散 MCP 工具） | ⚠️ 仅全量快照 | ❌ | ❌ | 开源 Apache-2.0 |
| **`ChromeDevTools/chrome-devtools-mcp`** | ❌ | ⚠️ 需调试端口 | ❌（离散工具） | ❌ | ❌ | ❌ | 开源，偏向性能与网络排错 |
| **`BrowserMCP/mcp` / `anomalyco/browser-control`** | ❌ | ✅ (MV3 扩展) | ❌（离散工具） | ❌ | ❌ | ❌ | 开源 |
| **`Browser-Use` / `Stagehand`** | ❌ | ⚠️ 需外部接管/CDP | ⚠️ SDK/自建 Loop | ❌ | ❌ | ❌ | 开源，偏独立 Python/TS 框架 |
| **`agy-computer-use` (v0.3 本项目)** | ✅ (`AGY Computer Use.app`) | ✅ (MV3 扩展 + CDP 双模) | ✅ (`cua_exec` 4 工具) | ✅ (`AXDiffStore` 稳定引用回收) | ✅ (`desktop.zoom` + `tab.zoom` + 元素截图) | ✅ (`listMenus`/`clickMenu` + `postToPid`) | **完全洁净室 MIT 开源** |

### 7.3 本机实测 Benchmark（`npm run bench -- --json`）

实测环境：`macOS 27.0.1 (Build 26A434)` / Apple Silicon `arm64` / `Node.js v26.13.1` / `Google Chrome 158`（40 行交互式 SaaS 仪表盘夹具 + Antigravity 活跃窗口）：

| 测量项 | 实测耗时 | 负载大小 | 估算 Token (`chars/4`) | 压缩率 / 对比结论 |
|---|---:|---:|---:|---|
| macOS `desktop.listWindows()` (5 次中位数) | **1.1 ms** | — | — | 热常驻 `serve` 进程免冷启动 |
| macOS `desktop.getWindowState()` 首次全量 AX | **22.4 ms** | 2,103 chars | ~526 tokens | 结构化控件树 + 坐标 |
| macOS `desktop.getWindowState()` 无变化增量 Diff | **12.9 ms** | 131 chars | ~33 tokens | 节省 **93.8%** 上下文 |
| macOS `ScreenCaptureKit` 窗口/屏幕截图 (`1440x810`) | **77.1 ms** | 74,371 bytes | 视觉按需调用 | 仅需像素验证时触发 |
| Chrome 158 原始 CDP `Accessibility.getFullAXTree` JSON | 6.7 ms | 238,139 chars | ~59,535 tokens | 未裁剪原始树极易打爆上下文 |
| Chrome 158 裁剪后紧凑 AX 快照 (`tab.ax.snapshot`) | **7.5 ms** | 22,557 chars | ~5,640 tokens | 较原始 CDP 缩减 **90.5%** |
| Chrome 158 点击变更后的 **增量 AX Diff** | **10.0 ms** | **468 chars** | **~117 tokens** | 较原始 CDP 缩减 **99.8%**；较紧凑快照缩减 **97.9%** |
| Chrome 158 `tab.content()` 正文 Markdown | **1.6 ms** | 971 chars | ~243 tokens | 网页阅读场景最低 Token 占用 |
| Chrome 158 整页 JPEG 截图 | 51.7 ms | 106,197 bytes | 视觉按需调用 | 可选叠加网页 `w1..wN` SoM 标注 |
| **5 步批量 `cua_exec` REPL 单轮执行** | **142.6 ms** | 1 次 MCP 往返 | — | `fill + click + waitFor + snapshot + network` 一轮跑完 |

### 7.4 v0.3 新增工程能力摘要

- **macOS 原生菜单栏与后台按键**：`desktop.listMenus()`、`desktop.clickMenu({ path: [...] })` 穿透 `AXMenu` 容器精确触达菜单项（含 Apple 菜单安全拦截）；`desktop.pressKey({ ..., background: true })` 支持通过 `CGEvent.postToPid` 向非前台窗口发送按键。
- **Chrome 企业级交互补全**：`tab.setInputFiles()`（强制阻塞 `~/.ssh`、`~/.aws`、`~/.config/agy-computer-use/`、`/etc` 等敏感路径上传）、`tab.network()`（脱敏查询参数密钥，不存 Cookie/Auth Header）、`tab.frames()` / `tab.evalInFrame()`、`tab.drag()` 与 `locator.screenshot()`。


---

## 八、v0.5 架构模块化重构与 Codex 对齐级性能优化

在完成全端协同（App / CLI / IDE / SDK）后，v0.5 围绕**单一职责分层、零死代码、低延迟对齐 Codex** 进行了系统重构（完整模块映射见 [PROJECT_INDEX.md](PROJECT_INDEX.md)）：

- **Swift 原生单次批量 Mach IPC**：`AXEngine.swift` 改用 `AXUIElementCopyMultipleAttributeValues` 一次获取节点 12 项属性（替代每节点 12 次串行 IPC）；`WindowManager.swift` 改用 `DispatchQueue.concurrentPerform` 并发补全缺失窗口标题；菜单栏引擎独立拆分至 `MenuEngine.swift`。
- **Chrome 端事件驱动与自适应静默**：将 1,071 行的 `browser-client.ts` 拆分为 `keys.ts`、`page-scripts.ts`、`tab-session.ts` 与精简编排器；用 `requestAnimationFrame + MutationObserver` 自适应静默等待（含 JS 弹窗防互锁竞态）替代固定 120ms 休眠，用 `MutationObserver` 替代 100ms 轮询 `waitFor`；`background.js` 6 个 CDP Domain 启用改为 `Promise.all` 并行执行。
- **Core 层精简与编译门禁**：`tsconfig` 开启 `noUnusedLocals` 与 `noUnusedParameters`；`repl.ts` 去除死接口并增加 64 项 AST 重写 LRU 缓存；`ax-diff.ts` 移除冗余 `lineSet` 预分配；新增 `screenshots.ts` 统一限制截图缓存上限。
- **实测对比提升**：macOS 首次 `getWindowState` 从 **22.4 ms 降至 6.1 ms（提速 3.67x，降 72.8%）**；macOS 无变化 Diff 从 **12.9 ms 降至 5.6 ms**；Chrome 5 步批量 `cua_exec` REPL 单轮耗时从 **142.6 ms 降至 69.0 ms（提速 2.07x，降 51.6%）**。

---

## 九、v0.6 深度竞品差距消弭与差异化创新

结合 2026 年主流竞品（OpenAI Codex `browser-control-interruption` / `webmcp` / `visibility`、Claude Code、`UI-TARS`、`Midscene.js`、`Stagehand`、`Peekaboo`）与 AntiGravity 用户社区高频痛点分析，`v0.6.0` 从大方向与细节层完成六项关键跃迁：

1. **本地 Apple Vision OCR + 按文本点击（`OCREngine.swift`）**
   - 解决 Canvas、Flutter、游戏引擎、Qt 及自绘工具栏缺少 `AXTitle` 的通用盲区：`desktop.ocr()`（支持 `en-US`、`zh-Hans`、`zh-Hant`、`ja-JP` 与 `fast`/`accurate` 档位）在本地 98ms 内完成识别并映射至左上角 UI 坐标系，`desktop.clickText()` 直接定位点击，无需上传高分辨率全屏截图。
2. **多显示器感知与窗口工程化（`WindowManager.swift`）**
   - 新增 `desktop.listDisplays()`、`displayId` 级截图/Zoom/OCR、`desktop.setWindowFrame()` 与 `desktop.minimizeWindow()`，补全复杂多屏研发桌面调控能力。
3. **Human-Agent 共驾安全、Click Ripple 与敏感应用策略（`HUDController.swift`、`InputEngine.swift`、`src/core/app-policy.ts`、`src/core/action-log.ts`）**
   - **人机抢占保护（Human Takeover Guard）**：当人工移动鼠标偏离 Agent 上次光标 >80px 时触发 `USER_INTERRUPTED`，并与全局 `Esc` 急停协同让权。
   - **Click Ripple 视觉反馈**：在点击目标坐标显示 220ms 半透明橙色波纹，提升操作可观测性。
   - **Fail-Closed 敏感应用策略**：默认阻止 1Password、Apple Passwords（密码）、Keychain Access、Bitwarden、KeePassXC 自动化，可通过 `~/.config/agy-computer-use/policy.json` 显式覆写。
   - **200 条脱敏操作审计环形缓冲区（`ActionLog`）**：通过 `desktop.history()`、`chrome.history()` 与 `cua_status` 返回结构化耗时与错误遥测。
4. **结构化网页提取、WebMCP 与失效引用自愈（`src/chrome/page-scripts.ts`、`tab-session.ts`）**
   - `tab.extract()` 1.0ms 内提取网页表格（含 40 行完整行数据）、独立控件与链接；`tab.selectOption()` 精确操作 `<select>`；`tab.webmcp()` 自动发现并调用网页 `navigator.modelContext` 工具；`tab.ax.click()` 在缓存 `backendDOMNodeId` 失效时自动执行单次重快照按 `role + name` 自愈重击。
5. **AntiGravity 交互式 Control Deck MCP App（`src/ui/` -> `ui://agy-cua/control-deck.html`）**
   - 基于 `@modelcontextprotocol/ext-apps` + `esbuild` 构建零外链严格 CSP 单文件 HTML（661.6 KiB，`text/html;profile=mcp-app`），挂载于 `cua_status` 的 `aux_pane` 侧边栏入口与 `structuredContent`，提供实时权限状态、多显示器列表、Chrome 已认领标签、操作审计时间线及 `Refresh` / `Hide HUD` / `Clear Abort` / `Release Chrome Tabs` 一键交互控制。
6. **v0.6.0 本机实测汇总**：22/22 测试全数通过；Apple Vision OCR 实时识别窗口 39 项文本仅耗时 **98.0 ms**；Chrome 40 行表格 `tab.extract()` 耗时 **1.0 ms**；macOS 首次 `getWindowState` **6.1 ms**；5 步批量 `cua_exec` REPL 单轮 **63.3 ms**。

---

## 十、v0.7 深度安全闭环、交互式可达性与离线轨迹回放

针对社区长链路“防翻车”核心诉求（**间接提示注入、失控死循环烧额度、覆盖层盲点误点击、事后黑盒难排查**）及 `cua-driver` / `agent-browser` / `Midscene` / `Claude in Chrome` 的交互细节优势，`v0.7.0` 完成六项关键加强：

1. **多层间接提示注入防护 + 域名读写策略（`src/core/injection-guard.ts`、`app-policy.ts`）**
   - `tab.content()` 与 `tab.extract()` 在页面内直接剥离 `display:none` / `visibility:hidden` / `opacity:0` / `fontSize:0` / `aria-hidden` / 离屏隐藏文本陷阱；同时对 Web AX / Markdown / `extract` 与 macOS AX / Vision OCR 文本执行注入特征扫描，命中即附带 `[SECURITY WARNING: ...]` 并在 Control Deck 计数告警。
   - `~/.config/agy-computer-use/policy.json` 扩展 `allowDomains` / `denyDomains` / `readOnlyDomains` 通配符策略（如仅允许读生产站点、禁止点击修改），在 `claimTab`、`newTab`、`goto` 与所有写操作强拦截。
2. **LoopGuard 死循环熔断机制（`src/core/loop-guard.ts`）**
   - 单次 `cua_exec` 强制动作预算上限（120 步 -> `ACTION_BUDGET_EXCEEDED`），并对连续 3 次同类失败或连续 3 次写操作后 UI AX 结构哈希无变化触发 `[LoopGuard Warning: ...]`，从运行时根治无限循环烧 Token 痛点。
3. **离线单文件 HTML 可视化轨迹回放（`src/core/trace-recorder.ts` + `trace.*`）**
   - 自动记录脱敏后的多端步骤、耗时比例条、告警信息与最多 25 张 JPEG 缩略图，通过 `trace.exportHtml()` 或 Control Deck 一键导出纯离线 HTML 审计报告（明暗主题切换 + Surface/Error 筛选，`0600` 权限持久化）。
4. **`interactiveOnly` 首帧压缩 + `desktop.click` 自愈 + 光标/后台细节打磨**
   - `AXDiffStore` 新增 `interactiveOnly: true`（与普通树独立维护基线并保持 Diff），实测 Chrome 40 行表格页面首帧从 `238,139 chars` 压降至 **`4,062 chars (~1,016 tokens)`**（较原始树缩减 **98.3%**、较常规精简树再降 **82.0%**）。
   - Swift 原生 `InputEngine` / `OCREngine` 支持 `restoreCursor: true`（点/滚后将鼠标无感归位而不误触 `USER_INTERRUPTED`），`desktop.status()` 实时透出 `aborted` / `guardTakeover`，`desktop.click` 支持失效 ref 单次自愈，`chrome.tabs.new(url, { active: false })` 支持后台安静新建标签页。
5. **Chrome 遮挡探测 + 语义 `tab.find()` + 移动视口仿真（`src/chrome/locators.ts`、`page-scripts.ts`、`tab-session.ts`）**
   - `TabLocator.click()` 通过穿透 Shadow DOM 的 `elementFromPoint` 命中校验（中心点 + 4 象限探测）识别遮挡浮层，避免盲目点击透传，同时支持 `{ force: true }` 显式穿透。
   - 新增 `tab.find()` 跨 Shadow DOM 语义排序搜索（实测 **`1.7 ms`**）与 `tab.setViewport()` CDP 响应式仿真。
6. **v0.7.0 本机实测汇总**：27/27 测试全数通过；Apple Vision OCR 识别 43 个文本项耗时 **`90.6 ms`**；`interactiveOnly` 压缩后仅 **`4,062 chars`（`6.9 ms`）**；`tab.find()` **`1.7 ms`**；`tab.extract()` **`0.9 ms`**；5 步批量 REPL **`65.2 ms`**。

---

## 十一、v0.8 Codex `26.1120.50957` 深度对齐与架构分层重构

对照最新 `codex-cli` 捆绑的 `browser` / `chrome` 插件规范（`api.json`、`tab-cleanup.md`、`session-naming.md`、`accessibility.md`、`confirmations.md`、`browser-control-interruption.md`）并审视本仓模块复杂度后，`v0.8.0` 在保持 100% 洁净室架构的基础上完成了四项深度对齐与代码整理：

1. **内置专题文档引擎 + 4 级行动确认摩擦策略（`src/core/docs-catalog.ts`、`repl.ts`）**
   - 将 Codex 的动作确认分层规范（必须交由人工 / 执行前必须即时确认 / 首轮预授权即可 / 默认免确认）与中断自然语言播报规则内化至 `AGENTS.md`、`SKILL.md` 及 REPL 内置 `help(topic)` / `docs.list()` / `docs.get(topic)`；同时支持 `display(shot)` 图片别名。
2. **回合级标签生命周期自动治理 + `chrome.nameSession()` + 扩展自愈（`browser-client.ts`、`tab-session.ts`、`background.js`、`popup.js`）**
   - 精确区分 `origin: "user" | "agent"` 与回合作用域标记（`markDeliverable()` / `markHandoff()` / `requestUserTakeover()`）：`endTurn(false)` 自动关闭未标记的临时 Agent 标签页、释放交付页/用户页并保持开放、保留交接页跨一轮继续，同时同步扩展端 `tabGroups` 会话分组名称及 50s WebSocket `pong` 心跳超时重连与无 `innerHTML` 安全弹窗。
3. **`tab.ax.*` / Playwright Locator / `desktop.*` 全原语对齐与大文件解耦（`tab-ax.ts`、`tab-media.ts`、`bridge-transport.ts`）**
   - 拆分 `MacOSBridgeTransport`、`createTabMediaTools`、`createTabAxApi`，补齐 `tab.ax.write()` 自动回显、`tab.ax.get()` 静默读取、`tab.ax.paste()`、`tab.ax.selectText()`、`click`/`pressKey` `duration` 长按、`disableDiffing` 别名、`tab.url()`/`title()`/`waitForURL()`/`waitForLoadState()`/`clipboard`、Locator `.last()`/`.filter({ hasText })`/`.innerText()`/`.isEnabled()`/`.dblclick()`/`.press()`/`.selectOption()`/`.setChecked()`，以及 `desktop.getState()` / `desktop.getApp()`。
4. **统一 `agy-cua` CLI 与实测汇总（`src/cli/agy-cua.ts`、`tests/v08-codex-parity.test.ts`）**
   - 新增统一 `agy-cua` 入口（`status` / `doctor` / `policy --init` / `traces` / `version` / `help`），全量 **30/30 测试全数通过**，40 行仪表盘 `interactiveOnly` 首帧 **`6.9 ms`（`4,062 chars`）**，`tab.extract()` **`0.9 ms`**，5 步 REPL **`64.3 ms`**。
