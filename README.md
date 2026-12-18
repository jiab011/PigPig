# PigPig

PigPig 是独立维护的中文 AI 面试准备应用，包含 macOS / Windows 桌面客户端、网页工作台和 Linux 服务端。
当前后台和 SQLite 数据库部署在自己的阿里云北京服务器，回答和实时语音使用自己的 DeepSeek 与阿里云百炼账号。

## 下载 macOS 客户端

从 [Releases 下载页](https://github.com/jiab011/PigPig/releases/latest) 下载：

- `PigPig-mac-arm64-0.1.3.dmg`：Apple Silicon Mac（M 系列芯片）安装包。
- `PigPig-mac-arm64-0.1.3.zip`：同一版本的应用压缩包。
- `SHA256SUMS.txt`：下载文件校验值。

需要 macOS 14.2 或更新版本。当前下载包为 arm64，不能作为 Intel Mac 安装包使用。
仓库为私有仓库，下载时需要登录已获授权的 GitHub 账号。

将 PigPig 拖入「应用程序」后打开。当前客户端版本为 **0.1.3**，默认连接
<https://39.106.168.163>；在「连接」菜单中可调整服务地址及直连方式。
已经安装的客户端保留自己的连接设置、账号会话和偏好，不随下载包重置。
账号由服务端管理员设置，安装包不包含管理员密码或模型 API Key。

当前构建使用本地临时签名，尚未配置 Apple Developer ID 签名及公证。

## 下载 Windows 客户端

从同一个 [Releases 下载页](https://github.com/jiab011/PigPig/releases/latest) 下载
`PigPig-windows-x64-0.1.3.zip`，完整解压后运行文件夹里的 `PigPig.exe`，无需安装 Node.js。
请保留解压目录内的其他文件。对应校验文件为 `PigPig-windows-x64-0.1.3-SHA256SUMS.txt`。

支持 Windows 10 2004（系统版本 19041）及更新版本、Windows 11，均为 x64。
默认连接同一套独立后台，使用相同工作空间和登录账号。Windows 包目前未做 Authenticode 签名。

可使用问答、系统音频与麦克风转写、悬浮窗、透明度调整和 Windows 悬浮窗捕获保护。
按 `Ctrl + Alt + P` 显示悬浮窗，或点击工作台中的「悬浮窗」按钮；打开悬浮窗时自动隐藏 PigPig 任务栏图标，关闭后恢复。
支持全局快答快捷键（默认 `Ctrl + Alt + K`，可录入键盘、组合键及鼠标左/右/中键与侧键）、全局滚轮同步滚动悬浮窗、右下角自由放大与缩窄拖拽（保持底部按钮可见且不超出工作区），以及全屏窗口置顶保持；
捕获保护的最终效果仍需在实际会议或浏览器共享的接收端确认。

## 功能

- 简历、知识库、岗位 JD 与面试记录管理；文档导入、搜索、导出和回收站。
- DeepSeek 问答，电脑面试仅转写面试官的系统音频，不开启本人麦克风；手机面试与模拟练习保留其所需麦克风。
- 快答立即使用当前面试官文字，不等待后台纠错；回答边生成边显示，保存记录不阻塞答案显示。
- 悬浮窗保留最新问题、简略回答和详细回答；正文为白色，回答标题为黄色。
- 字体大小、背景及文字透明度设置，文字不透明度支持 1%–100%；顶部和底部控制栏随文字一起变化。
- macOS 打开悬浮窗时仅隐藏 PigPig 自己的程序坞图标，系统程序坞及菜单栏遵循原有系统设置；关闭悬浮窗后恢复 PigPig 图标。
- 悬浮窗不显示横向或纵向滚动条，保留鼠标滚轮与全局滚动功能。
- macOS 与 Windows 均支持全局快答按键或鼠标按键录入、全局滚轮同步滚动悬浮窗，以及打开悬浮窗时仅隐藏 PigPig 自身图标（macOS 隐藏程序坞图标，Windows 隐藏任务栏图标，关闭悬浮窗后恢复）。
- 悬浮窗捕获保护仅作用于悬浮窗，主工作台需自行管理共享范围；实际效果取决于系统及共享软件。

首次采集音频或使用全局键鼠时，按 macOS 提示授予相应权限。关闭转写或离开面试时会释放音频采集。

## 本地构建客户端

需要 Node.js 24、macOS Xcode Command Line Tools。

```sh
npm ci
npm ci --prefix desktop
npm run make:mac --prefix desktop
```

Apple Silicon 输出位于 `desktop/out/PigPig-darwin-arm64/PigPig.app`，ZIP 位于
`desktop/out/make/zip/darwin/arm64/`。Intel 构建可使用 `npm run make:mac:intel --prefix desktop`，
但只有经过相应设备验证的安装包才会发布到下载区。

在 Windows 上使用 Node.js 24 构建：

```powershell
npm ci
npm ci --prefix desktop
npm run make:windows --prefix desktop
```

Windows 打包工作流在真实 Windows runner 上生成 x64 ZIP，检查 PE 可执行文件、
运行文件清单及 Electron 界面，然后只向现有版本的发布页添加 Windows ZIP 和独立校验文件。

## 独立服务端

生产部署使用 Ubuntu 24.04 x86_64、Node.js 24、SQLite、nginx 和 HTTPS/WSS。
完整步骤见 [Linux 部署说明](selfhost/README.md)。在开发电脑构建，在服务器运行生成的独立程序：

```sh
npm ci
npm run selfhost:build
node scripts/check-selfhost.mjs
node scripts/check-asr-relay.mjs
```

服务端密钥和管理员初始密码通过服务器私密环境文件提供，不提交到 GitHub，不打入客户端或部署包。
数据库与每日快照分别保存于自己的服务器数据目录和备份目录。当前数据库独立于原服务，
原服务历史记录需要另行导出及导入。

仓库主分支的自动检查使用独立测试数据库，不自动发布到 Cloudflare 或生产服务器。
服务端更新需要单独执行部署步骤。macOS 与 Windows 打包工作流可手动运行。

## 代码来源与维护

本仓库是 PigPig 的独立仓库，默认分支为 `main`，后续代码和下载在这里维护。
源码保留最初项目的提交记录与第三方依赖许可；历史使用说明保存在
[历史部署参考](docs/historical-cloudflare-setup.md)。当前服务不依赖原项目的服务器、数据库、域名或模型密钥。
