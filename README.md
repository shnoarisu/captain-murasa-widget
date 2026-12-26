# 村纱水蜜 · Captain Murasa for Codex

![村纱水蜜在打盹、掌舵、等你回复、检查和庆祝](docs/murasa-preview.gif)

## Codex 内置宠物

把 [captain-murasa](codex-pet/captain-murasa) 整个文件夹复制到 `$CODEX_HOME/pets/`。未设置 `CODEX_HOME` 时，Windows 使用 `%USERPROFILE%\.codex\pets\`，macOS 使用 `~/.codex/pets/`。确认目录结构为 `pets/captain-murasa/pet.json` 和同目录的 `spritesheet.webp`，然后在 Codex 桌面版的宠物选择器中选择 **村纱水蜜**。如果尚未显示，重启 Codex 后再看。

内置版只需要两个文件。9 组动作由 Codex 切换，包括抱锚打盹、左右踏浪、挥手、跳跃、失败、等待、掌舵与检查。它不需要 Node.js、独立进程或通知钩子。移除时切回其他宠物，再移走此文件夹。

## 可选的独立桌宠

需要常驻悬浮窗、中文气泡或提示音时使用。两种模式可以分别使用，同时启用会显示两只村纱。

1. Windows x64 可直接启动便携版。使用源码时，先安装 Node.js 22 或 24，在项目根目录运行 `npm ci` 和 `npm start`。
2. 确认系统能找到 Node.js 18 或更高版本的 `node`，在托盘图标右键菜单选 **Codex 通知 → 安装或更新通知**。源码也可运行 `npm run install-codex`。如果只想预览气泡，直接点 **测试完成提醒**。
3. 在 Codex 桌面端的 **设置 → Hooks** 或 CLI 的 `/hooks` 中审核并信任指向 `hooks/captain-murasa/notify.cjs` 的命令。按需重启 Codex 并新开本地对话。只有审核通过且客户端支持的事件才会生效。
4. 取消通知时，选 **Codex 通知 → 移除通知** 或运行 `npm run uninstall-codex`，再重启 Codex。退出桌宠仅关闭悬浮窗。移除通知不会卸载内置宠物。

| 事件 | 桌宠反应 |
| --- | --- |
| UserPromptSubmit | 醒来并提示出航 |
| PermissionRequest | 显示审批提示。审批仍在 Codex 内进行 |
| PreToolUse | 仅匹配提问工具。异步提问短暂显示，普通提问持续显示 |
| PostToolUse | 匹配的工具返回后收起等待提示 |
| PostModelRequest | 标注单次请求失败，后续请求成功后恢复工作 |
| Stop | 提示本轮完成，随后休息 |
| Interrupt、SessionEnd | 暂停或清理未结束的会话状态 |

实际表现取决于客户端上报的事件。例如 CLI 0.144.5 只能识别上表的前四项与 Stop。普通文本中的问句不会触发工具提醒。没有收到后续事件时，等待和工作状态最多保留 20 分钟。结束提示表示本轮回复已经结束。通知程序不验证工作结果。

安装器把命令合并进 `$CODEX_HOME/hooks.json`，修改已有文件时保留同目录的时间戳备份。它不修改 `config.toml`、`notify` 和信任设置。通知命令从标准输入读事件，只把状态、时间、固定文案和散列后的标识写入 `~/.gemini/murasa-widget/sources/codex-*.json`。不会保存提示词、回复、命令内容或工作目录，不访问网络，也不替用户批准操作。每个匹配事件会启动一个短时 Node.js 进程。

## 验证和重新生成

- `npm test` 运行 Codex 与 DeepSeek Harness 的离线测试。测试使用临时目录。
- `npm run build:pet` 用原包内的分层素材重新渲染 1536 × 1872 的 WebP，逐格验证 57 个动作帧、边界和 15 个透明空格，更新项目中的 `codex-pet/`。不会修改本机宠物目录。
- 参考 [Codex Hooks](https://learn.chatgpt.com/docs/hooks)、[宠物文件结构](https://github.com/openai/skills/blob/main/skills/.curated/hatch-pet/references/codex-pet-contract.md) 和 [动画帧布局](https://github.com/openai/skills/blob/main/skills/.curated/hatch-pet/references/animation-rows.md)。

人物分层、原始动画和桌宠基础代码来自提供的 Captain Murasa Widget 1.1.0。该版本新增 Codex 适配。原素材的权利归各自权利人所有。

## Antigravity and DeepSeek Harness

A frameless, transparent, always-on-top Electron desktop widget featuring animated TH17.5 chibi **Minamitsu Murasa** — napping on her anchor while idle and waking up with a nautical speech bubble & gentle ship-bell chime whenever Antigravity needs permission, asks a question, or finishes a job.

## How It Works
- **Separate Antigravity Plugin (`captain-murasa-notifier`):** Bundled under `antigravity-plugin/captain-murasa-notifier/` so the UI theme plugin (`captain-murasa`) stays completely hook-free.
- **DeepSeek Harness Plugin (`dsh-murasa-notifier`):** Zero-dependency host-side Cordis plugin bundled under `dsh-plugin/dsh-murasa-notifier/` that listens to `session/event` (`turn/start`, `approval/asked`, `approval/decided`, `tool/call` for `ask_user_question`, `tool/result`, `turn/end`) while ignoring historical replays and subagent turn ends.
- **Multi-Source Zero-Port Bridge:** Writes atomic per-source status files under `~/.gemini/murasa-widget/sources/` (`antigravity.json`, `dsh.json`) so Antigravity and DeepSeek Harness can share one Murasa widget simultaneously—active sticky permission/question prompts always take priority, and the bubble shows which agent is calling. Also stays compatible with legacy `status.json` and `~/.captain-murasa/status.json`.
- **Live States:**
  - **Idle:** Sleepy Murasa napping on her anchor (`Z z z`, 4s whole-sine loop).
  - **Working:** Awake waving/winking Murasa (*"Setting sail…"*).
  - **Needs Permission / Input:** Energetic wave + gold pulsing bubble (*"I need permission!"*, *"Captain, I've got a question!"*).
  - **Job's Done:** Celebratory waving/winking Murasa + jade bubble (*"Job's done!"*), then drifts back to sleep after ~18s.
  - **Error:** Vermilion bubble (*"Hit a reef! Something errored."*).

## Quick Start (macOS & Windows)

```bash
# 1. Install dependencies
npm install

# 2. Install the Antigravity and/or DeepSeek Harness notifier plugins
npm run install-plugin   # Antigravity
npm run install-dsh      # DeepSeek Harness (desktop profile)

# 3. Launch the floating Murasa widget
npm start
```

- **Drag** Murasa anywhere on screen.
- **Click** the speech bubble to dismiss it early.
- **Right-click** Murasa (or use the macOS menu bar / Windows system tray icon) to bring her to front, change widget size (`Tiny` / `Mini` / `Small` / `Medium` / `Large`), toggle **Always on Top** or **Notification Chime**, or fire **Test Notifications**.
- **Tray-Only Presence (macOS & Windows):** Hides from the macOS Dock and Windows taskbar (`skipTaskbar: true`), staying accessible from the menu bar / system tray. Includes the `v1.0.1` Windows transparent-frameless blur workaround (`maximizable: false`, `minimizable: false`, and `blur` background refresh for Electron 35's `electron#46882` title-bar bug) while keeping full drag & click interactivity.

## Packaging Installers

- **macOS (`.dmg` + `.zip`):**
  ```bash
  npm run dist:mac
  ```
- **Windows (`.exe` installer + portable `.exe`):**
  ```bash
  npm run dist:win
  ```
- **Both via GitHub Actions:** Push this repo to GitHub and run `.github/workflows/build.yml` (or tag `v1.0.0`) to download signed-ready macOS & Windows installers from Actions artifacts.
