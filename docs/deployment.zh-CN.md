# 在 Linux 上部署 AgencyOS

[English](deployment.md) | **简体中文** · [项目说明](../README.zh-CN.md)

下面两种方式都通过一个域名、用 HTTPS 对玩家提供服务：API 和构建后的 Web 只监听本机，由反向代理把 `/api/`、`/socket.io/` 转给 API，其余路径转给 Web。请把 `play.example.com` 换成你的域名。

| 服务 | 监听地址 | 是否对公网开放 |
| --- | --- | --- |
| MongoDB | `127.0.0.1:27017` | 不开放 |
| API 与 Socket.IO | `127.0.0.1:3001` | 经代理：`/api/`、`/socket.io/` |
| Web（构建产物） | `127.0.0.1:8080` | 经代理：其余路径 |
| 网易云音乐（可选） | `127.0.0.1:3004` | 不开放 |

服务器上要保留整个仓库，只复制 `dist/` 不够：API 启动时会读取 `knowledge-base/data/` 和 `sources/` 下的固定版本资料。`npm run dev` 和 `vite preview` 都只用于开发，不能当作部署方式。

已安装 systemd 服务的服务器可用[打包更新与回滚流程](packaged-deployment.zh-CN.md)。

升级到模块 SDK `0.3.0` 前，先看[角色卡迁移与回滚](sheet-migration.zh-CN.md)。服务上线后可按需[安装规则模块](module-sdk.zh-CN.md#13-安装与排查加载状态)或[安装主题](themes.zh-CN.md#安装主题)。

## 简易部署

适合在一台 Linux 服务器上给小团体使用。需要 Node.js 22+、git、Docker（运行 MongoDB）和 [Caddy](https://caddyserver.com/docs/install)（自动申请 HTTPS 证书）。域名的 DNS 要指向这台服务器，并开放 80 和 443 端口。

**1. 获取代码、构建并启动 MongoDB。**

```bash
git clone https://github.com/Slintchen/AgencyOS.git agencyos
cd agencyos
npm ci
npm run build
docker compose up -d mongodb
```

**2. 在仓库根目录创建 `.env`。**

```ini
MONGODB_URI=mongodb://127.0.0.1:27017/triangle_agency
HOST=127.0.0.1
PORT=3001
WEB_HOST=127.0.0.1
WEB_PORT=8080
WEB_ORIGIN=https://play.example.com
TRUST_PROXY=loopback
SESSION_TTL_DAYS=7
```

不部署音乐服务时，不要设置 `COC7_NETEASE_API_URL`。

**3. 创建第一个 GM。** 密码至少 10 位，输入时不显示，也不会被保存。

```bash
read -rsp 'GM 密码: ' GM_PASSWORD; echo; export GM_PASSWORD
npm run create-gm -- --email gm@example.com --name '总经理'
unset GM_PASSWORD
```

**4. 启动 API 和 Web。** 两条命令都会一直运行，请分别放在两个终端或 tmux 窗口里。需要开机自启时，改用完整部署中的 systemd 服务。

```bash
npm run start:server
```

```bash
npm run start:web
```

**5. 配置 Caddy。** 写入 `/etc/caddy/Caddyfile`，然后执行 `sudo systemctl reload caddy`。

```caddyfile
play.example.com {
	handle /api/* {
		reverse_proxy 127.0.0.1:3001
	}
	handle /socket.io/* {
		reverse_proxy 127.0.0.1:3001
	}
	handle {
		reverse_proxy 127.0.0.1:8080
	}
}
```

**6. 检查。** `curl https://play.example.com/api/v1/health` 应返回成功。打开网站，注册一个玩家，再从 GM 登录入口登录 GM。

Compose 启动的数据库没有密码，只监听本机。要长期对公网开放，请使用完整部署。

## 完整部署

以下以 Ubuntu 24.04 为例：用 systemd 管理服务，nginx 加 Let's Encrypt 证书，MongoDB 开启认证，并使用专用的服务用户。代码放在 `/srv/agencyos`，私有配置放在 `/etc/agencyos/agencyos.env`。

**1. 安装系统软件。** 也可以改为按 [Node.js](https://nodejs.org/en/download) 和 [MongoDB](https://www.mongodb.com/docs/manual/tutorial/install-mongodb-on-ubuntu/) 的官方说明安装。

```bash
sudo apt-get update
sudo apt-get install -y git curl gnupg nginx certbot python3-certbot-nginx
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
curl -fsSL https://www.mongodb.org/static/pgp/server-8.0.asc | sudo gpg --dearmor -o /usr/share/keyrings/mongodb-server-8.0.gpg
echo "deb [ arch=amd64,arm64 signed-by=/usr/share/keyrings/mongodb-server-8.0.gpg ] https://repo.mongodb.org/apt/ubuntu noble/mongodb-org/8.0 multiverse" | sudo tee /etc/apt/sources.list.d/mongodb-org-8.0.list
sudo apt-get update
sudo apt-get install -y mongodb-org
sudo systemctl enable --now mongod
```

服务器防火墙和云服务商的安全组都只开放 SSH、HTTP 和 HTTPS，不要开放 27017、3001、8080 或 3004。

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
```

**2. 创建服务用户，获取并构建固定提交。**

```bash
sudo useradd --system --create-home --home-dir /var/lib/agencyos --shell /usr/sbin/nologin agencyos
sudo install -d -o agencyos -g agencyos /srv/agencyos
sudo -u agencyos git clone https://github.com/Slintchen/AgencyOS.git /srv/agencyos
cd /srv/agencyos
sudo -u agencyos git checkout <提交或标签>
sudo -u agencyos npm ci
sudo -u agencyos npm run build
```

**3. 开启 MongoDB 认证。** 准备两个密码。应用用户的密码只用字母和数字（例如用 `openssl rand -hex 24` 生成），这样写进连接串时不需要转义。运行 `mongosh` 后输入：

```js
use admin
db.createUser({ user: "admin", pwd: passwordPrompt(), roles: ["userAdminAnyDatabase"] })
use triangle_agency
db.createUser({ user: "triangle_app", pwd: passwordPrompt(), roles: [{ role: "readWrite", db: "triangle_agency" }] })
exit
```

确认 `/etc/mongod.conf` 中有以下设置，然后执行 `sudo systemctl restart mongod`：

```yaml
net:
  port: 27017
  bindIp: 127.0.0.1
security:
  authorization: enabled
```

**4. 写入私有配置。** 只有 root 能修改这个文件，只有服务用户能读取。

```bash
sudo install -d -m 0750 -o root -g agencyos /etc/agencyos
sudo install -m 0640 -o root -g agencyos /dev/null /etc/agencyos/agencyos.env
sudoedit /etc/agencyos/agencyos.env
```

```ini
NODE_ENV=production
HOST=127.0.0.1
PORT=3001
WEB_HOST=127.0.0.1
WEB_PORT=8080
TRUST_PROXY=loopback
MONGODB_URI=mongodb://triangle_app:<应用用户密码>@127.0.0.1:27017/triangle_agency?authSource=triangle_agency
WEB_ORIGIN=https://play.example.com
SESSION_TTL_DAYS=7
```

`WEB_ORIGIN` 填写准确的浏览器来源，不带路径，多个来源用逗号分隔；它同时用于 CORS 和 Socket.IO 的来源检查。不要再创建 `/srv/agencyos/.env`：API 也会读取这个文件，那样就有了第二个配置来源。

**5. 安装 systemd 服务。** 创建 `/etc/systemd/system/agencyos-api.service`：

```ini
[Unit]
Description=Triangle Agency API
After=network-online.target mongod.service
Wants=network-online.target mongod.service

[Service]
User=agencyos
Group=agencyos
WorkingDirectory=/srv/agencyos
EnvironmentFile=/etc/agencyos/agencyos.env
ExecStart=/usr/bin/node apps/server/dist/index.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

再创建 `/etc/systemd/system/agencyos-web.service`，内容相同，只改四行：`Description=Triangle Agency Web`、`After=network-online.target`、`Wants=network-online.target` 和 `ExecStart=/usr/bin/node scripts/serve-web.mjs`。Web 服务只提供 `apps/web/dist` 中的文件，并拒绝 `/api` 和 `/socket.io` 路径。

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now agencyos-api agencyos-web
curl --fail http://127.0.0.1:3001/api/v1/health
curl --fail --head http://127.0.0.1:8080/
```

**6. 创建第一个 GM。** 公开注册只能创建玩家。该命令遇到已注册的邮箱会拒绝，不会把玩家提升为 GM，也不会重置密码。

```bash
cd /srv/agencyos
sudo -u agencyos bash -c 'set -a; . /etc/agencyos/agencyos.env; set +a
read -rsp "GM 密码（至少 10 位）: " GM_PASSWORD; echo; export GM_PASSWORD
node apps/server/dist/create-gm.js --email gm@example.com --name "总经理"'
```

**7. 配置 nginx 和 HTTPS。** 创建 `/etc/nginx/sites-available/agencyos`：

```nginx
server {
    listen 80;
    server_name play.example.com;
    client_max_body_size 10m;

    location /api/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /socket.io/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/agencyos /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d play.example.com
```

Certbot 会加上 HTTPS 配置并设置证书自动续期。`X-Forwarded-For` 直接替换为真实客户端地址，而不是在后面追加，这样客户端无法伪造限流所用的地址。图片上传最大 8 MiB，所以请求体上限设为 10 MB。不要在代理上缓存 `/api` 的响应。

**8. 从公网检查。** 通过 HTTPS：注册玩家、登录 GM，创建、报名并开始任务，在两个浏览器之间互发聊天和骰子（同时检查 WebSocket）。再上传一张图片，打开一个 CoC 房间，确认 CoC 私聊对其他参与者不可见。

**9. 可选：桌内配乐。** 按[配乐指南](music-library.md)设置 `AGENCY_MUSIC_NETEASE=public` 启用网易云公开匿名访问，或将 `AGENCY_MUSIC_CATALOG` 设为授权曲库只读清单的绝对路径。两者可并用，均为直连，无需网易云 Cookie 或下方服务。同时重启所有写入实例，检查 `/api/v1/protocol` 是否公告 `tables.music-v1` 和对应的 `tables.music-netease-v1`、`tables.music-library-v1` 中的一项或两项。

**仅限 CoC7 旧版音乐服务：** 以下步骤不会开启桌内配乐。安装辅助服务或个人登录均不授予整桌播放权。

把音乐服务安装到已被 Git 忽略的 `.runtime/` 目录：

```bash
cd /srv/agencyos
sudo -u agencyos npm install --prefix .runtime/coc7-music --ignore-scripts --no-audit --no-fund @neteasecloudmusicapienhanced/api@4.41.1
```

仿照 Web 服务再加一个 `agencyos-music.service`：设置 `WorkingDirectory=/srv/agencyos/.runtime/coc7-music`、`Environment=HOST=127.0.0.1`、`Environment=PORT=3004` 和 `ExecStart=/usr/bin/node node_modules/@neteasecloudmusicapienhanced/api/app.js`，去掉 `EnvironmentFile`。然后在配置文件中加入 `COC7_NETEASE_API_URL=http://127.0.0.1:3004`。要让守密人用自己的 Cookie 登录，还要加入用 `openssl rand -base64 32` 生成的 `COC7_MUSIC_COOKIE_KEY`。改完后重启 API。这个密钥要和数据库分开备份：丢失或更换后，已保存的守密人登录将无法读取。详见[音乐部署](coc7-music.md)和[音乐 Cookie 配置](music-cookie.zh-CN.md)。

**10. 备份、更新与回滚。** 每次更新前先备份：

> **桌内配乐数据例外**：不得让不兼容的新旧服务端混写同一库，也不要为回退音乐而还原整库。优先只退面板，保留兼容服务端。降级服务端前先冻结音乐写入、备份现状，核对歌单版本、回执和撤销记录。若目标版本不能执行撤销规则，须保持关联和取源关闭，或改用兼容修复版。
>
> 不要用未配置配乐的实例连接已启用桌内配乐的数据库，哪怕只想查看数据。同时移除 `AGENCY_MUSIC_NETEASE` 和 `AGENCY_MUSIC_CATALOG` 后重启将恢复旧模式并使新版授权失效。临时停用直连时按[回退说明](music-library.md)关闭网易云并改用空曲目清单，重启所有写入实例。已发出的公开链接须在源站撤销。

```bash
sudo install -d -m 0750 -o agencyos -g agencyos /var/backups/agencyos
sudo -u agencyos bash -c 'set -a; . /etc/agencyos/agencyos.env; set +a
mongodump --uri "$MONGODB_URI" --gzip --archive=/var/backups/agencyos/$(date +%F-%H%M).archive.gz'
```

然后更新到新的固定提交：

```bash
cd /srv/agencyos
sudo -u agencyos git fetch
sudo -u agencyos git checkout <新的提交或标签>
sudo -u agencyos npm ci
sudo -u agencyos npm run build
sudo systemctl restart agencyos-api
curl --fail http://127.0.0.1:3001/api/v1/health
sudo systemctl restart agencyos-web
```

更新后，玩家需要刷新已打开的页面。回滚时检出上一个提交，重新执行 `npm ci` 和 `npm run build`，再重启两个服务；如果新版本改动过数据，还要恢复备份：像备份命令那样先载入配置，再执行 `mongorestore --uri "$MONGODB_URI" --gzip --archive=<备份文件> --drop`。配置文件、数据库备份和音乐密钥都要放在受限的存储中，与代码分开保管。

查看日志：`sudo journalctl -u agencyos-api -n 100 --no-pager`。发布前在开发机上运行 `npm test`：测试需要 MongoDB 并会创建临时数据库，不要让它连到正在使用的数据库。NPC 图片 OCR 依赖 Windows，在 Linux 上会提示不可用，NPC 文本导入仍可使用。

## 平台 GM 系统设置

注册邮箱验证默认关闭。先升级全部 API 实例和 Web，在「系统设置 → 发信邮箱」测试收信，启用 SMTP，再用当前 GM 密码确认注册开关。启用 SMTP 也会使 GM 重置密码改为邮件交付。停用 SMTP 前必须先关验证。原账号登录不用补验；不支持 `auth.registration-email-v1` 的旧客户端可先用新版网页注册。关闭验证允许直接注册，但不写入已验证时间。投递失败不会自动关闭验证。

验证码有效期 10 分钟，一次有效，连续输错 5 次失效。新邮件被 SMTP 接收后才替换旧码，重发间隔 60 秒。滚动限额：邮箱每小时 5 次、每天 10 次；IP 发码每分钟 5 次、每小时 30 次，注册每小时 10 次、每天 30 次；全站每分钟 15 次、每小时 150 次、每天 500 次，同时发信 2 封。失败尝试也可能占用额度。MongoDB 存储带密钥的验证码摘要及共享限额。统计按北京时间自然日计算，结果保留 30 天。人机验证仅预留，尚未接入。

内网单一反向代理可设 `TRUST_PROXY=peer:<精确 IP>`，前提是该地址专供代理使用，且入口覆盖 `X-Forwarded-For`。否则保持未配置，本机代理可用 `loopback`。私有 SMTP 通道可同时设置 `AGENCY_SMTP_SOCKET`（运维控制的 Unix 套接字路径）和 `AGENCY_SMTP_SOCKET_HOST`（与证书一致的 SMTP 主机名），仅在主机名完全匹配且使用 465 隐式 TLS 时生效。套接字目录只读挂载，并限制访问用户。其他 SMTP 配置仍须使用公网地址。

首位平台 GM 登录后，从模块大厅左栏进入。建议先在「发信邮箱」保存公网 SMTP 配置，向自己的账号发送测试邮件，核实收件后再勾选自动发信。使用 TLS（常见端口 465）或强制 STARTTLS（常见端口 587）。发信服务器拒绝时保留旧密码；服务器接收不等于最终投递成功。若用户未收到或临时密码过期，可重新重置或关闭发信后私下交付新的临时密码。

SMTP 授权码加密存储。首次保存时，服务账号在其主目录下自动创建 `.agencyos/smtp.key`。可用 `AGENCY_SMTP_KEY_FILE` 指定受保护的持久路径，父目录须已存在且允许服务账号写入。请与数据库分开备份，勿放进 Web 目录或版本库。多实例须使用相同密钥。开桌策略和声明式模块包随 MongoDB 备份；上传见[模块 SDK](module-sdk.zh-CN.md#14-服务器上的模块放置位置)。

完整 SDK ZIP 与声明式清单均保存在 MongoDB。API 服务用户须能创建和写入平台根目录的 `var/sdk-modules`（仅供运行时解包，禁止通过 Web 暴露）；备份还原包括可执行代码，恢复前核对来源。完整包确认后 API 自动重载，其他实例须滚动重启。
