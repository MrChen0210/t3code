# 基于 T3 Code 的个人 Agent 平台

这是基于 [T3 Code](https://github.com/pingdotgg/t3code) 源码开发的非官方个人项目。它让编程 Agent 在你自己的电脑上运行，并通过统一界面管理会话、审批操作和查看代码变更。你可以在 Windows 电脑上发起任务，再用 Android 手机连接同一台服务端，查看进度或审批下一步操作。

本项目的开发目标是 **Windows 桌面端和 Android 移动端**。`develop` 是项目改造分支，`main` 用于同步上游。目前处于源码开发阶段，Windows 安装包和 Android APK 尚未完成构建验证。

## 功能

- **集中管理编程 Agent** — 接入已在本机安装和登录的 Codex、Claude Code、Cursor、OpenCode 等编程 Agent，也可接入兼容 [ACP](./docs/user/providers-acp.md) 的 Agent。模型使用与计费沿用对应服务的账号和订阅。
- **多端查看同一会话** — Windows 桌面端、Android 移动端和随服务端运行的浏览器界面可查看同一服务端上的会话。
- **远程访问** — 可通过局域网或 Tailscale 连接运行 Agent 的电脑。手机端连接方式见[远程访问说明](./docs/user/remote-access.md)。
- **内置 Git 工具** — 可为会话使用独立的 Git worktree，查看差异、提交修改、推送分支和创建 Pull Request。

## 从源码运行

项目锁定 Node.js `26.13.1`、pnpm `12.14.0` 和 Vite+ `1.8.0`。在 Git Bash 中克隆本仓库的 `develop` 分支，并在仓库根目录安装依赖：

```bash
 git clone --branch develop https://github.com/MrChen0210/t3code.git
 cd t3code
 pnpm install --frozen-lockfile
```

### Windows 桌面端

```bash
pnpm run dev:desktop
```

仓库提供 NSIS 安装包的构建入口 `pnpm run dist:desktop:win`。首次检出、系统依赖和构建前置条件见[开发手册](./docs/operations/00_development.md#first-checkout)。

### Android 移动端

配置与项目兼容的 JDK 和 Android SDK，启动 Android 模拟器或连接已开启 USB 调试的手机。在仓库根目录运行：

```bash
pnpm --dir apps/mobile run android:dev
```

开发客户端启动后，按[远程访问说明](./docs/user/remote-access.md)连接电脑上的服务端。

### 配置编程 Agent

至少安装并登录一个实际使用的 Agent。例如，安装 [Codex CLI](https://developers.openai.com/codex/cli) 后运行 `codex login`，或安装 [Claude Code](https://claude.com/product/claude-code) 后运行 `claude auth login`。其他 Agent 的设置见[接入说明](./docs/user/install.md#providers)。

## 文档

- [开发环境与首次启动](./docs/operations/00_development.md)
- [项目架构](./docs/internals/01_architecture.md)
- [远程访问](./docs/user/remote-access.md)
- [权限模式](./docs/user/permission-modes.md)
- [版本控制](./docs/user/source-control.md)
- [通过 MCP 连接外部 Agent](./docs/user/outside-agents.md)

## 许可证与品牌

源代码采用 [MIT 许可证](./LICENSE)。T3 Code 的名称、标识、应用图标等品牌资产适用上游的[商标与品牌政策](./TRADEMARK.md)。本项目由个人维护，与 T3 Tools, Inc. 无隶属或授权关系。
