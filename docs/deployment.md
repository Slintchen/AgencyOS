# Deploying AgencyOS on Linux

**English** | [简体中文](deployment.zh-CN.md) · [Project README](../README.md)

Both setups below serve players over HTTPS from one domain. The API and the built Web client listen only on localhost. A reverse proxy forwards `/api/` and `/socket.io/` to the API and every other path to the Web server. Replace `play.example.com` with your domain.

| Service | Listens on | Reached from the internet |
| --- | --- | --- |
| MongoDB | `127.0.0.1:27017` | Never |
| API and Socket.IO | `127.0.0.1:3001` | Through the proxy: `/api/`, `/socket.io/` |
| Web (built client) | `127.0.0.1:8080` | Through the proxy: all other paths |
| NetEase music (optional) | `127.0.0.1:3004` | Never |

Run the whole repository on the server, not only `dist/`. The API reads `knowledge-base/data/` and the pinned files under `sources/` at startup. Development servers (`npm run dev`, `vite preview`) are not deployment options.

For the existing systemd server, use the [packaged update and rollback procedure](packaged-deployment.md).

Before upgrading to Module SDK `0.3.0`, review [sheet migration and rollback](sheet-migration.md). With the server working, see [installing a rules module](module-sdk.md#13-installing-and-checking-status) or [installing a theme](themes.md#installing-a-theme) to add optional content.

## Quick deployment

Use this for a small group on one Linux server. You need Node.js 22+, git, Docker (for MongoDB) and [Caddy](https://caddyserver.com/docs/install), which obtains HTTPS certificates automatically. The domain's DNS must point at the server, and ports 80 and 443 must be open.

**1. Get the code, build it and start MongoDB.**

```bash
git clone https://github.com/Slintchen/AgencyOS.git agencyos
cd agencyos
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

## Full deployment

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
sudo -u agencyos git clone https://github.com/Slintchen/AgencyOS.git /srv/agencyos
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

**9. Optional: table music.** Follow the [table music guide](music-library.md#english). Set `AGENCY_MUSIC_NETEASE=public` for anonymous public NetEase access, `AGENCY_MUSIC_CATALOG` to an absolute read-only licensed catalog path, or both. Both stream directly without a NetEase Cookie or the helper below. Restart all writers together. Check `/api/v1/protocol` for `tables.music-v1` plus `tables.music-netease-v1`, `tables.music-library-v1` or both, as configured.

**Legacy CoC7 music only:** the following steps do not enable table music. Neither the helper nor a personal login grants group playback rights.

Install the music service into the ignored `.runtime/` folder:

```bash
cd /srv/agencyos
sudo -u agencyos npm install --prefix .runtime/coc7-music --ignore-scripts --no-audit --no-fund @neteasecloudmusicapienhanced/api@4.41.1
```

Add a third unit, `agencyos-music.service`, built like the Web unit. Use `WorkingDirectory=/srv/agencyos/.runtime/coc7-music`, `Environment=HOST=127.0.0.1`, `Environment=PORT=3004`, and `ExecStart=/usr/bin/node node_modules/@neteasecloudmusicapienhanced/api/app.js`, and leave out `EnvironmentFile`. Then add `COC7_NETEASE_API_URL=http://127.0.0.1:3004` to the configuration file. To let Keepers sign in with their own Cookie, also add `COC7_MUSIC_COOKIE_KEY`, generated with `openssl rand -base64 32`. Restart the API afterwards. Back up the key separately from the database: if you lose or change it, saved Keeper sign-ins can no longer be read. See [music setup](coc7-music.md) and [music Cookie](music-cookie.md).

**10. Back up, update and roll back.** Make a backup before every update:

> **Exception for table music data:** do not mix incompatible server writers or restore the entire database to undo music changes. Roll back the panel first, retaining the compatible server. Before a server downgrade, freeze music writes, back up current state and verify queue versions, receipts and revocations. If the target cannot enforce revocations, keep binding and source access disabled or use a compatible build.
>
> Do not point an unconfigured instance at a table music database, even for inspection. Restarting with both `AGENCY_MUSIC_NETEASE` and `AGENCY_MUSIC_CATALOG` unset restores legacy mode and invalidates newer consents. To suspend direct playback temporarily, disable NetEase, configure an empty track list and restart all writers as described in the [rollback guide](music-library.md#english). Revoke existing public URLs at the origin.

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

## Platform GM settings

Registration email verification defaults to off. Upgrade all API replicas and Web first. In **Settings → Outgoing mail**, test the mailbox, enable SMTP, then confirm the registration switch with the current GM password. This also enables mail delivery of GM password resets. Disable verification before disabling SMTP. Old accounts still sign in without a code. Clients without `auth.registration-email-v1` support can use the current Web registration page. Disabling the policy lets new users register without proof; it does not verify their addresses. A failed delivery never disables the policy.

Codes last 10 minutes, are single-use and expire after five wrong submissions. Only a successful submission to SMTP replaces a previous code. Wait 60 seconds between sends. Rolling limits: 5/hour and 10/day per email, 5/minute and 30/hour per IP for sends, 10/hour and 30/day per IP for registrations, 15/minute, 150/hour and 500/day for the service with two concurrent sends. Attempts, including failed delivery, can consume quota. MongoDB stores keyed code digests and shared limits. Counters use Shanghai calendar days, with 30-day outcome retention. Human verification is reserved, not active.

For one private proxy, set `TRUST_PROXY=peer:<exact IP>` only if the edge overwrites `X-Forwarded-For` and that address is reserved for the proxy. Otherwise leave it unset, or use `loopback` for a local reverse proxy. For a private SMTP relay, set both `AGENCY_SMTP_SOCKET` (operator-controlled Unix socket) and `AGENCY_SMTP_SOCKET_HOST` (exact SMTP certificate hostname). Only implicit TLS on port 465 for that host uses the socket. Mount the socket directory read-only and restrict access to the API account. Other SMTP settings still require public destinations.

After creating the first GM, use the module hall sidebar. Save a public SMTP endpoint, send a test to your own account and verify delivery before enabling automatic mail. Use TLS (usually 465) or mandatory STARTTLS (usually 587). SMTP rejection leaves the original password unchanged; acceptance does not guarantee inbox delivery. If mail is missing or expires, reset again or disable automatic mail and privately deliver a new temporary password.

SMTP credentials are encrypted at rest. On first save the service account creates `.agencyos/smtp.key` in its home. Set `AGENCY_SMTP_KEY_FILE` to use another protected persistent path with an existing writable parent. Back it up separately from MongoDB; never publish it in Web files or version control. Instances must share the same key. Hosting overrides and declarative packages are part of MongoDB backups. See [module installation](module-sdk.md#14-where-to-put-modules-on-a-server).

MongoDB stores SDK ZIPs and declarative manifests. Allow the service user to create and write private `var/sdk-modules` under the platform root. Never serve it on the Web. Restoring a backup can restore executable code: verify its origin first. After confirming an SDK package, the current standalone API reloads; restart other instances separately.
