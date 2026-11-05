# 面试猪

中文 AI 面试准备工作台。界面参考用户提供的面试猫截图，采用深蓝色背景、黄色按钮、面试卡片列表与全屏双栏工作台，保留面试猪品牌。

云端地址：<https://interview-pig.961114216.workers.dev>

## 已实现

- 面试 / 笔试 / 模拟会话创建，26 种语言及编程语言选择。创建正式面试时先选择“电脑面试”或“手机面试”。
- 岗位、公司、职位 JD、简历与多份知识库关联；职位 JD 会作为模型回答上下文。
- 双栏问题与回答、快答、模拟原题及回答反馈、计时、暂停、结束。
- 回答优先显示候选人能直接口述的内容，再补充思路；面试收尾、体验评价等场景同样先给现场回应，问题翻译放在回答之后。
- 电脑面试在电脑浏览器中运行，分别使用麦克风与系统音频两条 ASR 连接，标记为“我”和“面试官”；手机面试在手机浏览器中运行，只使用手机麦克风收取现场对话。支持阿里云 WebSocket 流式 ASR，并保留文件分段转写兼容模式。
- AI 会按顺序复核每段实时转写，结合说话人、岗位、职位 JD、关联简历/知识库和最近对话，修正常见同音字、漏字、重复、断句与技术术语；低置信度或模型失败时保留原始识别，发生修改时可展开核对原文。
- 实时 ASR 的短片段会先在浏览器中连续合并，停顿达到设置值后才作为完整消息提交；点击大号“快答”会先收尾当前缓存，避免只回答半句话。设置中可将“分句停顿”调整为灵敏（0.8 秒）、标准（1.4 秒）或稳健（2.2 秒）。
- 上传图片或用户主动选取窗口截图；支持最多 4 张图片和 3 秒倒计时自动答题。截图分析需要视觉模型。
- PDF、DOCX、TXT、Markdown 文字提取与编辑。PDF 最多 80 页、文件最多 10MB、文本最多 10 万字；扫描 PDF 需要另行 OCR。
- 服务端 D1 持久化、用户隔离、原子追加消息、记录搜索、Markdown/JSON 导出、软删除与恢复。
- 面试内设置面板：字号、自定义语音触发词、问题/答案翻译、答案语言跟随问题、简要回答、回答长度/风格、截图答题偏好；设置自动保存在此浏览器。
- 对话逐条复制/快答、答案翻页、Ctrl+Enter 快答、手机端对话/答案切换、WebMCP 模块导航与摘要读取。

## 本地运行

需要 Node.js 22.13+。以下命令在 PowerShell 中执行。

### 首次初始化

```powershell
npm ci
# 仅在 .env 不存在时创建，避免覆盖已填写的密钥
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm run build
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_mature_komodo.sql
```

数据库迁移仅需对每个本地 `.wrangler/state` 数据目录执行一次；删除该目录后才需要重新执行。首次初始化完成后，启动完整本地版本：

```powershell
npm run start
```

打开 http://127.0.0.1:8787 。在该终端按 `Ctrl+C` 即可关闭服务。

### 日常启动与代码修改

代码没有变化时，只需执行 `npm run start`。修改代码后，先重新构建再启动：

```powershell
npm run build
npm run start
```

`npm run dev` 用于开发时即时预览，默认地址为 http://localhost:5173；日常使用完整功能（包括与部署一致的 Worker 和本地 D1 数据）请使用 `npm run start`。生产环境运行在 Cloudflare Workers，并使用亚太区 D1 数据库。

## Windows 桌面悬浮窗

支持 Windows 10 2004 及更新的 x64 系统。从[客户端发布页](https://github.com/ASTPoseidon/interview-pig/releases/latest)下载 ZIP，解压后运行 `interview-pig.exe`。下载需登录有仓库权限的 GitHub 账号。客户端连接上方的 Cloudflare 地址，使用同一账号和面试记录。

更新客户端时提升桌面包版本，再在 GitHub Actions 手动运行 **Package Windows Desktop**。主分支的工作流会为该版本生成下载包并发布到客户端发布页。

进入「电脑面试」，点击顶部「悬浮窗」或按 `Ctrl + Alt + P`。小窗会置顶显示最新问题和口语回答，详细内容可展开。开始面试时先选择屏幕以授权 Windows 系统音频，再允许麦克风。关闭小窗可继续面试，回到面试列表或结束面试会清除小窗内容。

悬浮窗默认背景全透明，文字为 100% 不透明。点击小窗右上角的调节图标可分别调整背景与文字，设置保存在本机。拖动标题栏移动小窗，拖动右下角的手柄调整大小。

小窗顶部「实时转写」开关控制系统音频和麦克风。两行预览分别显示面试官和自己的识别进度，未成句的文字会即时更新。停止转写后可继续使用已有问答，面试计时继续运行。

「开启捕获保护」由 Windows 应用于小窗，默认关闭。效果取决于会议软件和捕获方式，可用相同共享方式检查预览。

本地打包和联调命令如下。联调前需用上面的 `npm run start` 启动本地网页。

```powershell
npm ci --prefix desktop
npm run start --prefix desktop
npm run make --prefix desktop
```

本地 ZIP 位于 `desktop/out/make/zip/win32/x64/`。网页和提示词通过原有云端部署更新，窗口或音频采集逻辑更新后重新生成桌面 ZIP。

## 云端部署

推送到 GitHub `main` 分支后，`.github/workflows/deploy.yml` 会完成检查、构建、D1 迁移和 Cloudflare 发布。仓库需要配置以下 GitHub Actions Secrets：

- `CLOUDFLARE_API_TOKEN`：限制到当前 Cloudflare 账号的 Workers 编辑令牌。
- `CLOUDFLARE_ACCOUNT_ID`：Cloudflare 账号 ID。

AI、ASR 和初始管理员密码直接保存在 Cloudflare Worker Secrets 中，不进入 GitHub 或源码。手动部署时执行：

```powershell
npm run cloudflare:deploy
```

## 配置真实 AI

首次启动使用用户名 `admin`、密码 `admin` 登录。进入「模型与语音设置 → 账号与密码」后可修改用户名和密码；修改不会改变原工作空间或面试记录。

网页「模型与语音设置」提供 DeepSeek / 自定义模型的 URL、API Key、模型名输入，以及连接测试。项目 `.env` 已配置模型密钥时，网页会直接使用服务端配置，无需重复输入 Key；只有临时覆盖项目配置时才需要在网页填写。网页临时填写的密钥仅保留在本页内存，刷新后清除。系统音频默认使用阿里云 Model Studio 的实时 ASR，也可改用 Audio Transcriptions 兼容服务。

将下列变量写入本地 `.env`，或在部署环境配置为服务端环境变量：

```dotenv
ADMIN_USERNAME=admin
ADMIN_PASSWORD=请为公网部署设置强密码
AI_API_KEY=你的服务密钥
AI_BASE_URL=https://api.openai.com/v1
AI_MODEL=gpt-4.1-mini
ASR_API_KEY=
ASR_BASE_URL=
ASR_MODEL=whisper-1
ASR_REALTIME_API_KEY=
ASR_REALTIME_BASE_URL=wss://dashscope.aliyuncs.com/api-ws/v1/realtime
ASR_REALTIME_MODEL=qwen3-asr-flash-realtime
```

支持 OpenAI 兼容 Chat Completions 与 Audio Transcriptions 接口，以及阿里云 `/realtime` 和 `/inference` 实时 ASR WebSocket 协议。截图需视觉模型；如使用不同语音服务，单独填写对应 ASR 前缀变量。登录后的模型设置页显示后端当前 AI/ASR URL 和模型名，项目密钥保持留空，不会通过配置接口回传浏览器。留空即可使用项目配置。网页临时编辑的配置仅保存在页面内存，不写入数据库或 Git。

每次打开设置页时读取一次后端配置，不定时轮询，也不在切回标签页或恢复网络时自动请求；需要时可手动点击“刷新配置”。读取配置不会覆盖正在编辑的草稿或已应用的临时配置。网页编辑只应用于本次会话，全局修改仍在 Cloudflare 配置并部署。若配置了 `ASR_REALTIME_API_KEY`，对应型号由 `ASR_REALTIME_MODEL` 决定；使用 WSS 的 `ASR_API_KEY` / `ASR_BASE_URL` 配置时，型号由 `ASR_MODEL` 决定。点击“测试实时连接”可查看连接实际使用的型号。现有语音连接需重新开启才能采用新的服务配置。

电脑面试中，面试猪运行在电脑浏览器；点击“开始面试”会依次请求系统音频和麦克风权限。系统音频共享选择器中请选择“整个屏幕”或目标标签页，并勾选“共享音频”；随后允许麦克风访问。手机面试中，面试猪运行在手机浏览器，网页只请求手机麦克风权限，不显示也不启动系统音频；通过手机进行语音或视频面试时建议开启扬声器或免提。浏览器将音频转为 16 kHz PCM，约每 100 ms 发送一段；暂停、结束或离开工作台时释放音频。

识别服务可能在很短的停顿处返回多个完成片段。网页会继续显示合并中的文字，并在“分句停顿”结束后一次性进入左侧对话、AI 纠错和自动答题流程。默认使用标准 1.4 秒；说话习惯停顿较多或问题仍被拆开时，在面试右上角「设置 → 分句停顿」选择“稳健”。

实时 ASR 遇到会话过期或短暂网络中断时，会保留已经授权的麦克风/系统音频并自动重建语音连接，界面显示“正在自动恢复收音”。短暂断线最多缓存最近 5 秒未发送的音频，持续故障会停止并提示检查；密钥、权限和额度错误需要先修正配置。暂停、结束或离开面试会取消重连。手机锁屏、浏览器被系统回收或音源被用户停止后，仍可能需要重新授权收音。

电脑面试默认支持语音关键词触发：你在麦克风说出“我想想”等关键词后，回答最近收到的面试官问题。手机面试的大号“快答”按钮会读取左侧最近一条手机通话转写并作答。可在设置中开启自动答题，或点击任意转写旁的快答。AI 已配置时，快答与自动答题会使用 AI 复核后的文本。来源标记依据输入通道，不是声纹或说话人识别；手机模式的单麦克风无法可靠区分通话双方。

模型请求包含所关联的简历/知识库（每份最多 16000 字，总计最多 45000 字）、最近 5 轮问答和最多 24 条近期角色转写（最多 16000 字）。这是每次请求提供上下文，不是训练模型或无限记忆。翻译和回答风格由已配置模型按提示生成；未配置模型时仍明确显示固定练习示例。

未配置 AI 时显示明确标注的固定练习框架，不冒充真实生成。截图和系统音频转写会提示配置服务，不返回假结果。麦克风和系统音频依赖已配置的 ASR 服务、浏览器授权及网络。

## 边界

不复用面试猫账号、余额或私有接口。未实现商业收费、微信登录、桌面客户端、全局快捷键、静默转发、跨设备客户端截图配对。模拟面试当前按内置题序进行，配置 AI 后对实际回答给出反馈与追问建议。没有模型密钥时无法验证在线模型生成与 ASR 的实际质量。

参考：
- https://offermore.cc/docs/interface
- https://offermore.cc/docs/quick-start
- https://kxrz2vyc88f.feishu.cn/wiki/TwoxwNOPtiz0wRkPM5CcQMXbnQc

已于 2026-09-17 通过公开页面 HTML 读取飞书主手册；Edge 自动连接在该环境不可用，未读取登录后的私有页面。

## 验证

```powershell
npx tsc --noEmit
node scripts/check-interview.mjs
node scripts/check-asr-recovery.mjs
node scripts/check-audio-capture.mjs
node scripts/check-model-settings.mjs
node scripts/check-project-configuration.mjs
npm run build
C:\Users\96111\Documents\Codex\bin\python.cmd scripts/create-fixtures.py
# smoke-api 需指向生产 Worker 的本地预览，避免开发模拟身份替换测试身份头。
$env:TEST_BASE_URL='http://127.0.0.1:8787'
node scripts/smoke-api.mjs
```

接口冒烟覆盖会话保存、练习回答、原子追加、计时并发、重复消息防护、用户隔离、跨站拒绝、三类文件解析、软删除与恢复。

2026-09-19：已通过类型检查、静态检查、生产构建、隔离数据库接口冒烟和服务端渲染检查；并使用当前 DeepSeek 项目配置验证真实回答与上下文语音纠错。屏幕共享、麦克风授权和嘈杂环境下的真实 ASR 效果仍需在你的 Edge 中试听确认。
