<p align="center">
  <img src="./assets/prod/t3-black-web-icon-192x192.png" width="96" height="96" alt="研伴图标" />
</p>

<h1 align="center">研伴</h1>

<p align="center">基于 <a href="https://github.com/pingdotgg/t3code">T3 Code</a> 的非官方定制版本，面向 Windows 与 Android 的中文使用体验。</p>

> 本项目基于开源项目 T3 Code 构建，遵循 MIT 许可证。本项目不是 T3 Code 官方项目，不代表 T3 Tools 官方立场，也未获得官方背书。

## 主要功能

- **统一管理编码智能体**：在一个界面中使用已登录的 Claude Code、Codex、Cursor、OpenCode、Grok Build、Antigravity、Kiro、Pi、Muse Code、fx 及任意 ACP 智能体。
- **桌面与移动端协同**：同一服务端，多端查看同一会话；支持手机审批与远程访问。
- **Git 工作流**：每个会话可使用独立 worktree，内置差异审阅、提交、推送与 Pull Request 入口。
- **Magpie 提供方双通道**：Magpie 导入的提供方与原生提供方相互独立；模型图标、思考等级按各自来源原样显示与使用。
- **中文界面**：软件名称、加载页、侧栏品牌、设置/关于页、安装包与 Android 应用名称统一为“研伴”。

## 平台范围

- **Windows**：提供桌面版与 NSIS 安装包（x64）；Windows 任务栏、窗口、快捷方式、安装包与 exe 显示名均为“研伴”。
- **Android**：应用名称与图标资源已同步为“研伴”（`apps/mobile` 的 Expo/Android 工程）；本仓库当前稳定版发布以 Windows 安装包为主，Android 安装包需按 Android 工具链单独构建。
- **macOS / iOS / Linux**：不在本定制版当前发布范围；仓库保留上游资源以保持构建兼容，不新增平台适配。

## 安装

### Windows 安装包

1. 打开 [Releases](https://github.com/MrChen0210/t3code/releases)。
2. 下载最新稳定版的 `T3-Code-<版本>-x64.exe`。
3. 运行安装包并按提示完成安装。

安装包只包含程序代码和应用资源，不包含你的项目、历史、设置、登录状态、数据库、日志、令牌或密钥。

### 在线升级与手动安装

- **当前已安装的 0.1.13-custom.20261205.47 旧界面无法直接在线升级到本版本（0.1.14-custom.20261209.74）**：请先手动下载本 Release 中的 `T3-Code-0.1.14-custom.20261209.74-x64.exe`，运行并覆盖安装一次。应用 ID、数据目录、更新通道与登录状态保持兼容，覆盖安装不会清除项目、历史、设置与登录状态。
- 本版本（0.1.14-custom.20261209.74）已包含 `app-update.yml`（指向 `MrChen0210/t3code`）与 `latest.yml` 更新元数据；已安装 0.1.14-custom.20261209.73 的用户可尝试应用内在线升级；若未检测到更新或升级失败，请手动下载本版本安装包覆盖安装。
- 更早的 0.1.13-custom.20261205.42 也无法在线升级（缺少 `app-update.yml`、升级界面未完成），同样必须手动下载并覆盖安装。

## 开发版与稳定版

- `custom/dev`：开发版分支，包含正在验证的最新功能，版本号随每次修复递增。
- `custom/main`：稳定版分支，仅合入已验证的开发版提交；每个稳定版使用独立标签（如 `stable-0.1.14-custom.20261209.74`）。
- 稳定版不包含开发版专用的数据目录隔离等仅在开发版使用的改动。

## 数据与隐私

- 应用 ID：`com.t3tools.t3code`（开发版为 `com.t3tools.t3code.dev`）。
- 用户数据目录：`t3code-v2`（稳定版）、`t3code-dev`（开发版）；本次品牌改名未修改目录、包名、更新通道或登录标识。
- 产品遥测（`ingest.t3.codes` 产品分析体系）已在稳定版中彻底删除，不再包含产品使用数据上报开关、no-op 服务或环境变量重新开启通道。
- 诊断、用户自配 OTLP 与移动端连接追踪等保留项的当前边界见仓库报告与 Release 说明。

## 上游来源与许可

- 上游项目：[pingdotgg/t3code](https://github.com/pingdotgg/t3code)
- 本项目为个人非官方定制版，保留上游版权、MIT 许可证与许可声明；详见仓库 [LICENSE](./LICENSE)。
- “T3 Code”“T3 Tools”等名称与商标归其权利人所有；本项目仅用于标识上游来源，不暗示任何官方关联或背书。

## 已知限制

- 当前稳定版发布以 Windows x64 安装包为主；Android 安装包需单独构建与发布。
- 已安装的 .47 旧界面无法直接在线升级到本版本，必须手动下载 `T3-Code-0.1.14-custom.20261209.74-x64.exe` 覆盖安装一次；之后才能实机验证应用内在线升级。
- 详细验证记录、已知限制与升级步骤以每次 Release 的中文说明为准。
