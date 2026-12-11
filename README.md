# AgencyOS · TRPG Platform

**English** | [简体中文](README.zh-CN.md)

**Platform** `v1.0.0-rc.4` · **Public API contract** `1.18.0`

AgencyOS is an independent tabletop role-playing platform. It currently ships **Triangle Agency** and **Call of Cthulhu 7th Edition** (*Face the Abyss*) and is evolving into a general platform that supports third-party rules modules. The project includes an independent API server, a Web app, and an official **Flutter Windows client in preview**. Official and independent clients use the same versioned API. The Electron prototype has been retired.

The official Windows client is maintained in **[triangle-agency-client-flutter](https://github.com/Slintchen/triangle-agency-client-flutter)**, with [English](https://github.com/Slintchen/triangle-agency-client-flutter/blob/main/README.md) and [简体中文](https://github.com/Slintchen/triangle-agency-client-flutter/blob/main/README.zh-CN.md) guides. It replaces the earlier [WinUI client](https://github.com/Slintchen/triangle-agency-client-winui), which stays available as a C# reference. The separate [Qt client](https://github.com/Slintchen/triangle-agency-client-qt) has its own implementation and documentation.

![Corporate landing page](docs/verification/homepage.jpg)

## Features

- Corporate homepage, onboarding, separate GM login, dashboards, internal mail, announcements and permission-filtered archives. New mail and announcements pop up as notifications, including those that arrived while you were offline.
- Triangle Agency: one character per player, ARC abilities, QA, portraits, work/life tracks, document unlocks and GM grants; mission recruitment, room chat, server dice, individual reports and GM settlement.
- Face the Abyss: multiple investigators, five attribute sets, point-buy scenarios, XLSX import, occupation templates, assets, inventory and mandatory card review before opening.
- CoC investigations: private NPCs and local OCR, percentile dice, growth, state announcements, private conversations and private rolls, exports, selectable Keeper narration and NetEase API Enhanced BGM.

The modules share accounts, **not** character resources or campaigns. The platform itself does not interpret rules; each module implements its own. Narrative and unresolved rules require GM/Keeper adjudication, and no module claims to automate a whole rulebook.

## Quick start

Requirements: Node.js **22+**, npm and MongoDB. Run from the repository root. Windows:

```powershell
npm ci
Copy-Item .env.example .env
npm run db:setup
npm run db:start
npm run dev
```

Web: **http://localhost:5173**. API: **http://127.0.0.1:3001/api/v1**. On other operating systems, provide MongoDB yourself or use `docker compose up -d mongodb`. Start only one database on port 27017.

There is no default administrator password. Create GM accounts with the server CLI; public registration creates players. See [development](docs/development.md) for instructions, configuration and required source files, and [Deployment](#deployment) below to run the platform on a server.

BGM is optional. Follow [music setup](docs/coc7-music.md); `npm run dev` does not start that separate service. Keepers may optionally [sign in with their own NetEase Cookie](docs/music-cookie.md) to request tracks permitted by their account, including entitled VIP tracks. Cookie storage requires a private server encryption key; credentials are never sent to players. Unset `COC7_NETEASE_API_URL` if you do not deploy the service; the labelled public-link fallback does not guarantee every song is playable.

Custom dice, Luck spending, recall, NPC speech and combat rounds are covered by the [CoC7 play guide](docs/coc7-play.md).

## Deployment

Both setups below serve players over HTTPS from one domain. The API and the built Web client listen only on localhost. A reverse proxy forwards `/api/` and `/socket.io/` to the API and every other path to the Web server. Replace `play.example.com` with your domain.

| Service | Listens on | Reached from the internet |
| --- | --- | --- |
| MongoDB | `127.0.0.1:27017` | Never |
| API and Socket.IO | `127.0.0.1:3001` | Through the proxy: `/api/`, `/socket.io/` |
| Web (built client) | `127.0.0.1:8080` | Through the proxy: all other paths |
| NetEase music (optional) | `127.0.0.1:3004` | Never |

Run the whole repository on the server, not only `dist/`. The API reads `knowledge-base/data/` and the pinned files under `sources/` at startup. Development servers (`npm run dev`, `vite preview`) are not deployment options.

For the existing systemd server, use the [packaged update and rollback procedure](docs/packaged-deployment.md).

### Quick deployment

Use this for a small group on one Linux server. You need Node.js 22+, git, Docker (for MongoDB) and [Caddy](https://caddyserver.com/docs/install), which obtains HTTPS certificates automatically. The domain's DNS must point at the server, and ports 80 and 443 must be open.

**1. Get the code, build it and start MongoDB.**

```bash
git clone https://github.com/Slintchen/triangle-agency-platform.git
cd triangle-agency-platform
npm ci
npm run build
docker compose up -d mongodb
```

**2. Create `.env` in the repository root.**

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

Do not set `COC7_NETEASE_API_URL` unless you also run the music service.

**3. Create the first GM.** The password (at least 10 characters) is read without being shown or saved.

```bash
read -rsp 'GM password: ' GM_PASSWORD; echo; export GM_PASSWORD
npm run create-gm -- --email gm@example.com --name 'General Manager'
unset GM_PASSWORD
```

**4. Start the API and the Web server.** Each command keeps running, so give each its own terminal or tmux window. To start them at boot, use the systemd units from the full deployment.

```bash
npm run start:server
```

```bash
npm run start:web
```

**5. Configure Caddy.** Put this in `/etc/caddy/Caddyfile`, then run `sudo systemctl reload caddy`.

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

**6. Check it.** `curl https://play.example.com/api/v1/health` should succeed. Open the site, register a player, and sign in as the GM from the GM login page.

The Compose database has no password and listens only on localhost. For a long-running public server, use the full deployment.

### Full deployment

This example uses Ubuntu 24.04 with systemd, nginx with a Let's Encrypt certificate, MongoDB with authentication, and a dedicated service user. The code lives in `/srv/agencyos` and the private configuration in `/etc/agencyos/agencyos.env`.

**1. Install the system packages.** Instead of these commands, you can follow the official [Node.js](https://nodejs.org/en/download) and [MongoDB](https://www.mongodb.com/docs/manual/tutorial/install-mongodb-on-ubuntu/) instructions.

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

Open only SSH, HTTP and HTTPS, both in the server firewall and in your cloud provider's security group. Never open 27017, 3001, 8080 or 3004.

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
```

**2. Create the service user, then fetch and build a fixed commit.**

```bash
sudo useradd --system --create-home --home-dir /var/lib/agencyos --shell /usr/sbin/nologin agencyos
sudo install -d -o agencyos -g agencyos /srv/agencyos
sudo -u agencyos git clone https://github.com/Slintchen/triangle-agency-platform.git /srv/agencyos
cd /srv/agencyos
sudo -u agencyos git checkout <commit-or-tag>
sudo -u agencyos npm ci
sudo -u agencyos npm run build
```

**3. Turn on MongoDB authentication.** Choose two passwords. For the application user, use letters and digits only (for example from `openssl rand -hex 24`) so that it needs no escaping in the connection string. Run `mongosh` and enter:

```js
use admin
db.createUser({ user: "admin", pwd: passwordPrompt(), roles: ["userAdminAnyDatabase"] })
use triangle_agency
db.createUser({ user: "triangle_app", pwd: passwordPrompt(), roles: [{ role: "readWrite", db: "triangle_agency" }] })
exit
```

Make sure `/etc/mongod.conf` contains these settings, then run `sudo systemctl restart mongod`:

```yaml
net:
  port: 27017
  bindIp: 127.0.0.1
security:
  authorization: enabled
```

**4. Write the private configuration.** Only root can change the file, and only the service user can read it.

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
MONGODB_URI=mongodb://triangle_app:<app-password>@127.0.0.1:27017/triangle_agency?authSource=triangle_agency
WEB_ORIGIN=https://play.example.com
SESSION_TTL_DAYS=7
```

`WEB_ORIGIN` lists the exact browser origins without paths, separated by commas. It controls both CORS and Socket.IO. Do not also create `/srv/agencyos/.env`: the API reads that file too, which would give it a second configuration source.

**5. Install the systemd services.** Create `/etc/systemd/system/agencyos-api.service`:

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

Then create `/etc/systemd/system/agencyos-web.service` with the same content, changing four lines: `Description=Triangle Agency Web`, `After=network-online.target`, `Wants=network-online.target` and `ExecStart=/usr/bin/node scripts/serve-web.mjs`. The Web server serves only `apps/web/dist` and refuses `/api` and `/socket.io` paths.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now agencyos-api agencyos-web
curl --fail http://127.0.0.1:3001/api/v1/health
curl --fail --head http://127.0.0.1:8080/
```

**6. Create the first GM.** Public registration only creates players. The command refuses an email that is already registered: it never promotes a player or resets a password.

```bash
cd /srv/agencyos
sudo -u agencyos bash -c 'set -a; . /etc/agencyos/agencyos.env; set +a
read -rsp "GM password (10+ characters): " GM_PASSWORD; echo; export GM_PASSWORD
node apps/server/dist/create-gm.js --email gm@example.com --name "General Manager"'
```

**7. Configure nginx and HTTPS.** Create `/etc/nginx/sites-available/agencyos`:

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

Certbot adds the HTTPS server block and sets up certificate renewal. `X-Forwarded-For` is replaced with the real client address rather than appended to, so clients cannot forge the address that rate limits use. Uploads need the 10 MB body limit, because images can be up to 8 MiB. Do not cache `/api` responses at the proxy.

**8. Check it from the internet.** Over HTTPS: register a player, sign in as the GM, create, join and start a mission, then exchange chat and dice between two browsers (this also checks WebSocket). Upload an image, open a CoC room, and confirm that private CoC conversations are not visible to other participants.

**9. Optional: music.** Install the music service into the ignored `.runtime/` folder:

```bash
cd /srv/agencyos
sudo -u agencyos npm install --prefix .runtime/coc7-music --ignore-scripts --no-audit --no-fund @neteasecloudmusicapienhanced/api@4.41.1
```

Add a third unit, `agencyos-music.service`, built like the Web unit. Use `WorkingDirectory=/srv/agencyos/.runtime/coc7-music`, `Environment=HOST=127.0.0.1`, `Environment=PORT=3004`, and `ExecStart=/usr/bin/node node_modules/@neteasecloudmusicapienhanced/api/app.js`, and leave out `EnvironmentFile`. Then add `COC7_NETEASE_API_URL=http://127.0.0.1:3004` to the configuration file. To let Keepers sign in with their own Cookie, also add `COC7_MUSIC_COOKIE_KEY`, generated with `openssl rand -base64 32`. Restart the API afterwards. Back up the key separately from the database: if you lose or change it, saved Keeper sign-ins can no longer be read. See [music setup](docs/coc7-music.md) and [music Cookie](docs/music-cookie.md).

**10. Back up, update and roll back.** Make a backup before every update:

```bash
sudo install -d -m 0750 -o agencyos -g agencyos /var/backups/agencyos
sudo -u agencyos bash -c 'set -a; . /etc/agencyos/agencyos.env; set +a
mongodump --uri "$MONGODB_URI" --gzip --archive=/var/backups/agencyos/$(date +%F-%H%M).archive.gz'
```

Then update to a new fixed commit:

```bash
cd /srv/agencyos
sudo -u agencyos git fetch
sudo -u agencyos git checkout <new-commit-or-tag>
sudo -u agencyos npm ci
sudo -u agencyos npm run build
sudo systemctl restart agencyos-api
curl --fail http://127.0.0.1:3001/api/v1/health
sudo systemctl restart agencyos-web
```

Players should refresh open pages after an update. To roll back, check out the previous commit, run `npm ci` and `npm run build` again, and restart both services. If the release changed data, also restore the backup: load the configuration as in the backup command, then run `mongorestore --uri "$MONGODB_URI" --gzip --archive=<file> --drop`. Keep the configuration file, the database backups and the music key in restricted storage, apart from the code.

Read the logs with `sudo journalctl -u agencyos-api -n 100 --no-pager`. Run `npm test` on a development machine before you release: the tests need MongoDB and create temporary databases, so never point them at the live database. NPC image OCR depends on Windows; on Linux it reports that it is unavailable, and NPC text import still works.

## Excel character sheets (CoC7)

Players import investigators from `.xlsx` character sheets (up to 4 MB). Supported templates:

| Template | Recognized by | Read through |
| --- | --- | --- |
| COC七版半自动人物卡 v1.9.5（移动端） | 人物卡 sheet layout | Fixed cells |
| COC七版规则空白卡 18.11.1 | 更新说明 version 18.11.1 | Dice-bot `.st` command, skill table headers and labels |
| COC七版规则空白卡 CY23 Plus Final | 建卡 sheet mentions CY23 | Same as above |
| 洛版空白卡 v10（洛儿 2025/10/10） | 忠诚伙伴 sheet or Luo'er credit | Same as above |
| Any other sheet with a computed `.st` command | — | Same as above (generic) |

- Attributes, Luck, HP/MP/SAN, identity, skills with their occupation/personal/growth split, specialties, background, story, items and weapons are imported; coverage varies by template.
- The occupation follows the sheet's occupation index (366 occupations, including the 18.11.1 supplements and Luo v10 extensions); the sheet's occupation cell becomes the investigator's own occupation title.
- Blank or out-of-range values are listed for the player to fill in by hand. Skill allocation is checked against the occupation and new-card rules; the results are advisory and kept for the Keeper's card review. Attributes above 99 are imported and highlighted in red during review.
- Only saved formula results are read; macros, encrypted files and oversized content are rejected.

Full details: **[Excel character sheet support list](docs/coc7-xlsx-support.md)** (Chinese).

## Documentation

| Guide | English | 简体中文 |
| --- | --- | --- |
| Documentation index | [Docs Index](docs/README.md) | [文档总览](docs/README.zh-CN.md) |
| Project | [README](README.md) | [项目说明](README.zh-CN.md) |
| Development | [Guide](docs/development.md) | [开发指南](docs/development.zh-CN.md) |
| Module SDK | [Module SDK](docs/module-sdk.md) | [模块 SDK](docs/module-sdk.zh-CN.md) |
| Platform Theme SDK | [Theme SDK](docs/themes.md) | [主题 SDK](docs/themes.zh-CN.md) |
| Third-party clients | [Tutorial](docs/client-development.md) | [接入教程](docs/client-development.zh-CN.md) |
| Runnable HTTP example | [Example](examples/client/README.md) | [示例说明](examples/client/README.zh-CN.md) |

Detailed existing references (Chinese): [TA API](apps/server/API.md), [CoC7 API](apps/server/COC7_API.md), [knowledge base](knowledge-base/README.md), [TA verification](docs/verification.md), [CoC verification](docs/coc7-verification.md), [Excel character sheet support list](docs/coc7-xlsx-support.md). [Public OpenAPI 3.1](contracts/openapi-v1.json) provides the versioned field and file contract, also served at `GET /api/v1/openapi.json`. [Compatibility policy](docs/api-compatibility.md) · [Desktop guide](docs/desktop.md) · [Independent PowerShell client](examples/powershell/README.md).

## Repository and validation

```text
apps/server/       Fastify, MongoDB and TA Socket.IO server
apps/web/          React / TypeScript / Vite client
packages/module-sdk/ Rules module SDK forwarding package (@agencyos/module-sdk)
contracts/         Reviewed OpenAPI, error-code and theme JSON Schema snapshots
examples/modules/  Runnable sample rules module (dice-chat)
examples/themes/   Runnable sample theme (coc7-clue-board)
examples/powershell/ Independent non-JavaScript HTTP client
examples/client/   Dependency-free HTTP integration example
docs/              Development, SDK, integration, release and verification docs (docs/README.md)
knowledge-base/    Rule summaries, references and design decisions
sources/           Pinned server-side material; contains spoilers
scripts/           Database, music and knowledge-base utilities
```

```powershell
npm run build
npm test
npm run kb:validate
```

Tests require MongoDB and use disposable, separately named test databases. Platform CI checks rule snapshots, the public API and the independent PowerShell client. See the [native client guide](docs/desktop.md) for build and cross-repository verification.

## License and attribution

Original program code is **AGPL-3.0-or-later** with [additional terms](apps/web/public/licenses/AGPL-ADDITIONAL-TERMS.txt) on attribution, origin and names: [LICENSE](LICENSE). Anyone may use, fork and earn money with it; whoever distributes a modified version, or lets others use one over a network, must offer those users its complete source. The [example clients](examples) stay under the [MIT License](examples/LICENSE). The site's art design, including the AgencyOS logo, is © [亚楠观光团团长](https://space.bilibili.com/14678542) under **[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)**. Official art resources come from the official Triangle Agency third-party resource library and remain © Haunted Table, LLC. Scope of each: [software, art and third-party boundaries](SOFTWARE_LICENSE.md). Fonts, rulebooks, translations and other third-party materials retain their own rights and licenses. HarmonyOS Sans attribution appears in the application's About page; [original font license](apps/web/public/fonts/harmonyos-sans/LICENSE.txt).

Triangle Agency is by Haunted Table and relevant authors; Call of Cthulhu belongs to Chaosium and relevant rights holders. This project is not affiliated with either publisher. Source priority and pinned revisions are recorded in the [knowledge base](knowledge-base/README.md). Do not relicense third-party rules as software or expose server-only source material to clients.
