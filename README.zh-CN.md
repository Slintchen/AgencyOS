# AgencyOS · 跑团平台

[English](README.md) | **简体中文**

**平台版本** `v1.0.0-rc.4` · **公开 API 契约** `1.18.0`

AgencyOS 是独立跑团平台，目前内置 **《三角机构》** 和 **CoC7「直面深渊」** 两个规则模块，正在改造为可接入第三方规则模块的通用平台。项目包含独立 API 服务端、Web 应用和预览中的 **Flutter 官方 Windows 客户端**。官方和第三方客户端使用同一套版本化公开 API。Electron 原型已退役。

官方 Windows 客户端单独维护于 **[triangle-agency-client-flutter](https://github.com/Slintchen/triangle-agency-client-flutter)**，提供 [English](https://github.com/Slintchen/triangle-agency-client-flutter/blob/main/README.md) 与[简体中文](https://github.com/Slintchen/triangle-agency-client-flutter/blob/main/README.zh-CN.md)说明。它取代了早先的 [WinUI 客户端](https://github.com/Slintchen/triangle-agency-client-winui)，后者保留作 C# 参考实现。独立的 [Qt 客户端](https://github.com/Slintchen/triangle-agency-client-qt)有自己的实现和文档。

![企业风格首页](docs/verification/homepage.jpg)

## 功能

- 企业首页、员工入职、独立GM登录、工作台、内部邮件、公告及按权限过滤的档案。新邮件和公告会弹出提示，离线期间的也会在上线时补弹。
- 三角机构：玩家唯一角色卡、ARC能力、QA、立绘、工作／生活轨道、文档解锁与特许；任务招募、外勤图文通讯、服务端掷骰、个人报告与GM统一结算。
- 直面深渊：多调查员卡、五组属性选一、购点剧本、Excel导入、职业模板、资产、背包与开团前强制审卡。
- CoC调查：私有NPC与本机OCR、百分骰、成长、状态公告、私聊及私骰、记录导出、KP可选消息样式及网易云API Enhanced背景音乐。

两个模块共享账号，**不共享角色资源和任务数据**。平台本身不解释规则，规则由各模块实现；叙事条件与未决规则仍由GM／守密人裁定，模块也不声称自动执行整本规则书。

## 快速启动

需要 Node.js **22+**、npm 和 MongoDB。在仓库根目录运行，Windows示例：

```powershell
npm ci
Copy-Item .env.example .env
npm run db:setup
npm run db:start
npm run dev
```

Web默认 **http://localhost:5173**，API默认 **http://127.0.0.1:3001/api/v1**。其他系统请自行提供MongoDB，或用 `docker compose up -d mongodb`；不要在27017端口同时启动两套数据库。

没有默认管理员密码。GM通过服务端命令创建，普通注册只能成为玩家。账号创建、配置和必要来源文件见[开发指南](docs/development.zh-CN.md)，部署到服务器见下方[部署](#部署)。

音乐是可选服务，见[音乐部署](docs/coc7-music.md)。`npm run dev` 不会启动该独立服务。守密人可选择[用本人的网易云Cookie登录](docs/music-cookie.zh-CN.md)，按账号权限请求完整音源，包括具备授权的VIP歌曲；保存凭证需配置服务端加密密钥，Cookie不会发送给玩家。未部署音乐服务时应取消 `COC7_NETEASE_API_URL` 配置，已标注的公开外链回退不保证所有曲目可播。

自定义骰、燃运、撤回、NPC 发言和战斗轮见 [CoC7 调查功能说明](docs/coc7-play.zh-CN.md)。

## 部署

下面两种方式都通过一个域名、用 HTTPS 对玩家提供服务：API 和构建后的 Web 只监听本机，由反向代理把 `/api/`、`/socket.io/` 转给 API，其余路径转给 Web。请把 `play.example.com` 换成你的域名。

| 服务 | 监听地址 | 是否对公网开放 |
| --- | --- | --- |
| MongoDB | `127.0.0.1:27017` | 不开放 |
| API 与 Socket.IO | `127.0.0.1:3001` | 经代理：`/api/`、`/socket.io/` |
| Web（构建产物） | `127.0.0.1:8080` | 经代理：其余路径 |
| 网易云音乐（可选） | `127.0.0.1:3004` | 不开放 |

服务器上要保留整个仓库，只复制 `dist/` 不够：API 启动时会读取 `knowledge-base/data/` 和 `sources/` 下的固定版本资料。`npm run dev` 和 `vite preview` 都只用于开发，不能当作部署方式。

已安装 systemd 服务的服务器可用[打包更新与回滚流程](docs/packaged-deployment.zh-CN.md)。

### 简易部署

适合在一台 Linux 服务器上给小团体使用。需要 Node.js 22+、git、Docker（运行 MongoDB）和 [Caddy](https://caddyserver.com/docs/install)（自动申请 HTTPS 证书）。域名的 DNS 要指向这台服务器，并开放 80 和 443 端口。

**1. 获取代码、构建并启动 MongoDB。**

```bash
git clone https://github.com/Slintchen/triangle-agency-platform.git
cd triangle-agency-platform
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

### 完整部署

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
sudo -u agencyos git clone https://github.com/Slintchen/triangle-agency-platform.git /srv/agencyos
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

**9. 可选：音乐服务。** 把音乐服务安装到已被 Git 忽略的 `.runtime/` 目录：

```bash
cd /srv/agencyos
sudo -u agencyos npm install --prefix .runtime/coc7-music --ignore-scripts --no-audit --no-fund @neteasecloudmusicapienhanced/api@4.41.1
```

仿照 Web 服务再加一个 `agencyos-music.service`：设置 `WorkingDirectory=/srv/agencyos/.runtime/coc7-music`、`Environment=HOST=127.0.0.1`、`Environment=PORT=3004` 和 `ExecStart=/usr/bin/node node_modules/@neteasecloudmusicapienhanced/api/app.js`，去掉 `EnvironmentFile`。然后在配置文件中加入 `COC7_NETEASE_API_URL=http://127.0.0.1:3004`。要让守密人用自己的 Cookie 登录，还要加入用 `openssl rand -base64 32` 生成的 `COC7_MUSIC_COOKIE_KEY`。改完后重启 API。这个密钥要和数据库分开备份：丢失或更换后，已保存的守密人登录将无法读取。详见[音乐部署](docs/coc7-music.md)和[音乐 Cookie 配置](docs/music-cookie.zh-CN.md)。

**10. 备份、更新与回滚。** 每次更新前先备份：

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

## Excel 人物卡（CoC7）

玩家可从 `.xlsx` 人物卡导入调查员（最大 4 MB）。支持的模板：

| 模板 | 识别依据 | 读取方式 |
| --- | --- | --- |
| COC七版半自动人物卡 v1.9.5（移动端） | “人物卡”表布局 | 固定单元格 |
| COC七版规则空白卡 18.11.1 | “更新说明”版本号 18.11.1 | `.st` 骰娘指令 + 技能表头 + 标签 |
| COC七版规则空白卡 CY23 Plus Final | “建卡”表含 CY23 | 同上 |
| 洛版空白卡 v10（洛儿 2025/10/10 更新） | “忠诚伙伴”表或洛儿署名 | 同上 |
| 其他含已计算 `.st` 指令的人物卡 | — | 同上（通用读取） |

- 导入八项属性、幸运、HP／MP／SAN、身份信息、技能（含职业／兴趣／成长分项）、专长、背景、背景故事、物品与武器；各模板覆盖范围略有不同。
- 职业按表格的职业序号确定（共 366 个职业，含 18.11.1 补充职业与洛版扩展职业），表格“职业”格填入人物卡的“职业名称”。
- 表格缺少或超出范围的数值会列出，由玩家手动补填；技能分配会对照职业与建卡规则自动检查，结果只作提示，保存在卡上供守密人审卡。超过 99 的属性照常导入，审卡时标红。
- 只读取已保存的公式结果；含宏、加密或超大内容的文件会被拒绝。

详细说明见 **[Excel 人物卡支持列表](docs/coc7-xlsx-support.md)**。

## 文档

| 文档 | English | 简体中文 |
| --- | --- | --- |
| 文档总览 | [Docs Index](docs/README.md) | [文档总览](docs/README.zh-CN.md) |
| 项目介绍 | [README](README.md) | [项目说明](README.zh-CN.md) |
| 开发与部署 | [Guide](docs/development.md) | [开发指南](docs/development.zh-CN.md) |
| 模块 SDK | [Module SDK](docs/module-sdk.md) | [模块 SDK](docs/module-sdk.zh-CN.md) |
| 平台主题 SDK | [Theme SDK](docs/themes.md) | [主题 SDK](docs/themes.zh-CN.md) |
| 第三方客户端 | [Tutorial](docs/client-development.md) | [接入教程](docs/client-development.zh-CN.md) |
| 可运行HTTP示例 | [Example](examples/client/README.md) | [示例说明](examples/client/README.zh-CN.md) |

现有详细参考为中文：[TA API](apps/server/API.md)、[CoC7 API](apps/server/COC7_API.md)、[知识库](knowledge-base/README.md)、[TA验收](docs/verification.md)、[CoC验收](docs/coc7-verification.md)、[Excel 人物卡支持列表](docs/coc7-xlsx-support.md)。`GET /api/v1/openapi.json` 提供版本化的请求／返回字段、错误、文件与事件契约，仓库快照见 `contracts/openapi-v1.json`。

## 目录与检查

```text
apps/server/       Fastify、MongoDB与TA Socket.IO服务端
apps/web/          React / TypeScript / Vite客户端
packages/module-sdk/ 规则模块 SDK 转发包（@agencyos/module-sdk）
contracts/         经审阅的 OpenAPI、错误码与主题 JSON Schema 快照
examples/modules/  可运行示例规则模块（通用团 dice-chat）
examples/themes/   可运行示例主题（深渊线索板 coc7-clue-board）
examples/powershell/ 独立 PowerShell 客户端
examples/client/   无外部依赖的HTTP示例
docs/              开发、SDK、接入、发布与验收文档（见 docs/README.zh-CN.md）
knowledge-base/    规则摘要、引用与设计决策
sources/           固定版本服务端资料，含剧透
scripts/           数据库、音乐与知识库工具
```

```powershell
npm run build
npm test
npm run kb:validate
```

测试需要 MongoDB，会使用并清理独立命名的测试数据库。平台 CI 检查规则快照、公开 API 和独立 PowerShell 客户端。原生客户端的构建及联调入口见[客户端指南](docs/desktop.zh-CN.md)。

## 许可与署名

原创程序代码采用 **AGPL-3.0-or-later**，见 [LICENSE](LICENSE)，并有关于署名、来源与名称的[附加条款](apps/web/public/licenses/AGPL-ADDITIONAL-TERMS.txt)。任何人都可以使用、制作分支并以此盈利；分发修改版，或通过网络让他人使用修改版，须向这些使用者提供完整源码。[示例客户端](examples)仍采用 [MIT 许可](examples/LICENSE)。本站美术设计（含 AgencyOS 标识）版权属于[亚楠观光团团长](https://space.bilibili.com/14678542)所有，采用 **[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hans)**。官方美术资源来自三角机构官方第三方资源库，权利归 Haunted Table, LLC 所有。各自范围见[软件、美术和第三方材料边界](SOFTWARE_LICENSE.md)。字体、规则书、译文及第三方资产保留各自权利与许可。HarmonyOS Sans署名集中在站点「关于平台」页面，亦可查看[原始字体许可](apps/web/public/fonts/harmonyos-sans/LICENSE.txt)。

《三角机构》属于Haunted Table及相关作者，《克苏鲁的呼唤》属于Chaosium及相关权利人；项目与出版方没有官方隶属关系。来源优先级和固定版本见[知识库](knowledge-base/README.md)。不得将第三方规则改授软件协议，或向客户端公开仅供服务端使用的原稿。

## 官方项目客户端与接口兼容

官方 Windows 客户端的构建和打包在独立仓库进行。参见[客户端指南](docs/desktop.zh-CN.md)、[完整公开契约](contracts/openapi-v1.json)、[兼容约定](docs/api-compatibility.zh-CN.md)、[独立 PowerShell 客户端](examples/powershell/README.zh-CN.md)。官方与第三方平等接入业务 API。
