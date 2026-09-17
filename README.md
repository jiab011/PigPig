# 面试猪

中文 AI 面试准备工作台，参考面试猫的公开工作流程，使用独立品牌与界面实现。

## 已实现

- 工作台、面试 / 笔试 / 模拟会话创建，26 种语言选择。
- 岗位、公司、简历与多份知识库关联。
- 双栏问题与回答、快答、模拟原题及回答反馈、计时、暂停、结束。
- 浏览器麦克风识别；阿里云 WebSocket 流式 ASR 可实时转写用户主动共享的系统音频，并保留 8 秒文件分段转写兼容模式。
- 上传图片或用户主动选取窗口截图；支持视觉模型时分析题目。
- PDF、DOCX、TXT、Markdown 文字提取与编辑。PDF 最多 80 页、文件最多 10MB、文本最多 10 万字；扫描 PDF 需要另行 OCR。
- 服务端 D1 持久化、用户隔离、原子追加消息、记录搜索、Markdown/JSON 导出、软删除与恢复。
- 偏好设置、响应式布局、键盘可用的对话框、WebMCP 模块导航与摘要读取。

## 运行

需要 Node.js 22.13+。

```powershell
npm ci
Copy-Item .env.example .env
npm run build
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_mature_komodo.sql
npm run dev
```

仅在首次初始化本地数据库时执行该迁移。开发地址以命令输出为准，默认 http://localhost:5173 。`/` 与 `/app` 都可打开。生产部署由 Sites 运行 Worker，并自动应用迁移。

## 配置真实 AI

网页「偏好设置」已提供 DeepSeek / 自定义模型的 URL、API Key、模型名输入，以及连接测试。默认地址为 `https://api.deepseek.com`，默认模型为 `deepseek-flash`（以服务商当前名称为准）。密钥仅保留在本页内存，刷新后需要重新输入。系统音频默认使用阿里云 Model Studio 的 `qwen3-asr-flash-realtime`，可改用 Audio Transcriptions 兼容服务。

将下列变量写入本地 `.env`，或在部署环境配置为服务端环境变量：

```dotenv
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

支持 OpenAI 兼容 Chat Completions 与 Audio Transcriptions 接口，以及阿里云实时 ASR WebSocket 接口。截图需视觉模型；如使用不同语音服务，单独填写对应 ASR 前缀变量。服务端环境变量不会发送给网页；用户在设置页临时填写的密钥仅保存在页面内存，并经同源 Worker 转发，不写入数据库或 Git。

使用实时转写时，在浏览器共享选择器中选择“整个屏幕”并勾选“共享系统音频”。浏览器将音频转为 16 kHz PCM，约每 100 ms 发送一段；阿里云服务端 VAD 返回临时文本和完整句子，完整句子才会写入问题输入框。

未配置 AI 时显示明确标注的固定练习框架，不冒充真实生成。截图和系统音频转写会提示配置服务，不返回假结果。麦克风识别依赖 Edge/Chrome 的 Web Speech API、网络及用户授权；部分语言是否可用取决于浏览器。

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
npm run build
C:\Users\96111\Documents\Codex\bin\python.cmd scripts/create-fixtures.py
# smoke-api 需指向生产 Worker 的本地预览，避免开发模拟身份替换测试身份头。
$env:TEST_BASE_URL='http://127.0.0.1:8787'
node scripts/smoke-api.mjs
```

接口冒烟覆盖会话保存、练习回答、原子追加、计时并发、重复消息防护、用户隔离、跨站拒绝、三类文件解析、软删除与恢复。

浏览器连接不可用，因此尚未实际验证屏幕共享/麦克风授权或 WebMCP 浏览器运行时。
