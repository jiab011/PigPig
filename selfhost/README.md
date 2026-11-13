# PigPig 独立 Linux 部署

此部署目标不依赖 Cloudflare 账号、Workers 或 D1。原 Cloudflare 部署方式保留。

运行要求：Ubuntu 24.04 x86_64、Node.js 24、至少 1GB 内存（建议 2GB 以上）。
在开发电脑构建，服务器只运行生成的 `dist/standalone`。1GB 实例建议配置交换空间，
不在服务器上安装构建工具或执行生产构建。

```sh
npm ci
npm run selfhost:build
node scripts/check-selfhost.mjs
```

构建包包含运行依赖、网页资源、语音连接边界和建表迁移，不含密钥、配置文件或数据库。
`selfhost/server.mjs` 必须作为启动入口，以接收已经过身份和来源校验的语音 WebSocket。
默认只监听 `127.0.0.1:3000`，通过反向代理提供经过可信证书保护的 HTTPS/WSS。

## 服务端配置

将下列变量放到服务器私有文件 `/etc/pigpig/runtime.env`，权限设为 `600`。
通过 systemd 的 `EnvironmentFile` 载入。禁止提交到源码库或放入静态网页目录。

- `ADMIN_USERNAME`：自己的管理员账号。
- `ADMIN_PASSWORD`：至少 16 字符的初始强密码。修改账号密码后以数据库中的密码为准。
- `PIGPIG_ORIGIN`：客户端使用的完整 HTTPS 来源，例如 `https://pig.example.com`。
  初次内部检查可使用 `http://127.0.0.1:3000`。
- `PIGPIG_DATABASE_PATH=/var/lib/pigpig/pigpig.sqlite`。
- `PIGPIG_MIGRATIONS_DIR=/opt/pigpig/current/migrations`。
- `AI_API_KEY`、`AI_BASE_URL`、`AI_MODEL`：自己的 DeepSeek 或兼容模型配置。
- `ASR_REALTIME_API_KEY`、`ASR_REALTIME_BASE_URL`、`ASR_REALTIME_MODEL`：自己的百炼实时语音配置。

百炼北京地域可使用 `qwen3-asr-flash-realtime`；接入地址与密钥的地域、业务空间必须匹配。
如果控制台提供业务空间专属地址，使用控制台对应的 `/api-ws/v1/realtime` WSS 地址。
回答和语音服务的 API Key 不会在配置接口回传浏览器。

## 数据与升级

数据库及 WAL 文件位于 `/var/lib/pigpig`，运行用户为禁止交互登录的 `pigpig`。
程序位于 `/opt/pigpig/releases`，`/opt/pigpig/current` 指向当前版本；更新程序不覆盖数据目录。
`pigpig-backup.timer` 每天生成一份 SQLite 一致性快照，并检查完整性；快照位于
`/var/backups/pigpig`，权限为 `600`，不上传到其他服务。当前不会自动删除旧快照，
需要定期检查磁盘占用并另行安排异地备份。
现有 Cloudflare 的历史记录需要单独导出、核对归属和导入，部署源码不会自动迁移数据。

公开访问前，配置可信证书、来源和反向代理的 WebSocket 升级；代理应覆盖
`Host`、`X-Forwarded-Host`、`X-Forwarded-Proto` 和 `X-Real-IP`，清除外部传入的
`CF-Connecting-IP`。语音位置关闭代理缓冲并允许长连接。HTTP 入口只用于证书校验和 HTTPS 重定向。
中国内地的域名服务按接入商的备案要求开通；IP 地址本身不代表免除相关要求。
