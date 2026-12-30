# 桌内配乐：公开曲库与网易云 / Table music: public library and NetEase

API 1.60.0 / SDK 0.3.17。CoC7 1.25.0 和 DND 1.13.0 支持桌内配乐。两种来源默认关闭，可单独开启或并用，**均无需音乐账号、任何网易云 Cookie 或旧版 CoC7 辅助服务**。两项均未配置时沿用旧模式。

在 API 进程设置下列环境变量后，同时重启所有共用数据库的写入实例。登录后检查 `/api/v1/protocol` 是否公告 `tables.music-v1` 和对应来源能力，且运行中的模块启用了 `tables.features.music=true`。能力只表示接口已启用，不保证音源在线。

## 网易云公开匿名访问

显式设置 `AGENCY_MUSIC_NETEASE=public`，对应能力为 `tables.music-netease-v1`。匿名指访问网易云时不使用个人登录；仍需登录 AgencyOS 并在桌内就座。

1. 开场后，现任主持人打开「桌内配乐」→「展开歌单」→「网易云音乐」。选「关键词搜索」查歌曲或歌手（最多 30 首）；选「单曲」或「公开歌单」则填对应的数字 ID 或 `music.163.com` 链接（歌单最多预览 100 首）。链接无法识别时改填数字 ID。
2. 核对曲名、歌手、专辑和时长（如有），勾选后点「添加所选」。**本桌歌单合计最多 30 首**，包括已有曲目和管理员曲库曲目。「全选可添加」会跳过已有曲目，最多选满剩余名额。重复、超额或版本冲突时整批不写入；歌单变化后请重新预览。单曲也可在「手动添加」中填 ID 或链接。
3. 选曲并点「播放本桌配乐」。每位想听的人（包括主持人）自行点「加入聆听」。浏览器直连音源，AgencyOS 不中转音频。

这不是网易云官方商用接口。**预览只提供曲目信息，不是播放许可**；导入成功也不保证能听。仅在获准时使用，遵守服务条款和版权限制。会员、付费、地域限制、下架、限流或上游变更都可能导致查询或播放失败。不会借用主持人的账号或会员权益。

客户端接口（省略 `/api/v1`，仅限进行中的现任主持人）：`POST /tables/{id}/music/netease` 传 `{kind: 'search' | 'playlist' | 'song', input: string}`，只预览，不改歌单。`PATCH /tables/{id}/music` 传 `{action: 'import', ids: string[], version, operationId}`，按顺序一次性追加选中的网易云单曲 ID 字符串。使用音乐摘要的 `version` 和新的 UUID；结果不明时用原请求和原 UUID 重试。

正式站点使用 HTTPS。若配置了 CSP，请检查 `media-src` 是否允许 `https://music.163.com` 及其 HTTPS 媒体重定向（本次 Chromium 实测为 `https://*.music.126.net`）。HTTP 回环页的分段请求可能使用不同协议，不能代替 HTTPS 验收。不要放宽客户端的混合内容限制。

## 管理员公开曲库

自 API 1.59.0 起支持。仅使用你拥有或获准公开发布、直连播放和多人同听的素材。**不要放入个人订阅、临时签名链接或需要保密的资源。** 平台按席位发地址，但公开链接本身不随离席失效。移除公开文件须在源站执行。不要让源站重定向到不受信任的域名。

1. 将媒体放在独立 HTTPS 站点，配置正确的音频 MIME、Range 和有效证书。确认桌面和手机可直接访问，反向代理的 `media-src` 允许该站。媒体不要经 AgencyOS 中转。
2. 在 API 主机上建立只读 UTF-8 JSON 文件（不放在 Web 可访问目录），把以下占位站点、路径、标题与秒数换成自己的。`license` 表示管理员确认具有公开直连许可，不是系统替你取得授权。

```json
{
  "version": 1,
  "license": "public-direct-playback",
  "origin": "https://audio.example.org",
  "tracks": [
    { "id": "10001", "title": "雨声", "duration": 60, "path": "/ambience/rain.ogg" }
  ]
}
```

3. 设 `AGENCY_MUSIC_CATALOG` 为该文件在 API 进程内的**绝对路径**，容器需只读挂载。所有共用数据库的写入实例同时切换并重启。清单上限 4 MiB，1–10,000 首；编号为 1–18 位正整数字符串，不可重复、复用或带前导零。时长大于 0 且不超过 86,400 秒。`origin` 使用规范 HTTPS 源，不带路径或末尾斜杠。路径以 `/` 开头，目录用英文字母、数字、下划线或连字符，文件名还可含点（首字符除外），不接受查询或片段。
4. 确认实例公告 `tables.music-library-v1`。主持人在「展开歌单」后输入 `library:10001`，点「添加曲目」并选择播放；听众自行加入。编号由管理员提供，客户端不下载整份清单。改标题不改时长。仅开启管理员曲库时，旧网易云曲目保留原编号和顺序，但不可取源。

## 故障与回退

- `AGENCY_MUSIC_NETEASE` 填入 `public` 以外的非空值时，仅可使用另行配置的有效管理员曲库；没有可用曲库则停止添加和取源，不退回旧模式。开启公开网易云或误填该开关时，CoC7 旧登录仅可清理，不会借用主持人凭据播放。
- 曲库清单启动时读取一次。文件不合法时 API 仍可用，日志提示 `Invalid AGENCY_MUSIC_CATALOG`。仅配置曲库时，清单无效会使添加及取源返回 503；正常清单中不存在的编号返回 400。变更清单后重启；现有歌单保存添加时的标题和时长。更换媒体使用新编号，并移除旧项。
- 先备份。优先只回退客户端，保留兼容内核。临时停用两种直连时，移除 `AGENCY_MUSIC_NETEASE`，将 `AGENCY_MUSIC_CATALOG` 指向一份空曲目清单并重启（故意进入上述不可用模式）。**移除两项配置**并重启则退回旧模式并使新授权代次失效；旧接口不会把 `library:` 项发给网易云。不要混用不同配置的写入者或直接降级到不理解这些记录的旧二进制。

## 本地网络验证

先构建当前 Web 生产包，再用仓库已有的 Node 依赖、Python 3.11+（Playwright、Chromium、cryptography）及本机 MongoDB（27017）执行 `python scripts/music-network.py`。需空闲的回环端口 5371 和 5372。脚本为每档新建随机测试库，在退出时清理；只使用自动生成的两种脉冲和短期测试证书，不调用外部音乐平台。

- 预览入口 5371 向 5372 转发。两条并发下载校准共享下行，实测速率须在标称 1、5 Mbps 的 95%～102%。页面入桌后开始计量；独立 HTTPS 音频不经过该入口。
- 1 名 KP 和 5 名玩家使用分开的 Chromium 上下文。验证自愿加入、单席媒体延迟、迟到、退出、音量、切歌时并发聊天与公开 D100、切断 WebSocket 后重订及暂停。媒体时钟从浏览器原生音频对象采样，不替换播放实现。
- `switchPayloadBytes` 只统计本次切歌的两类事件文本及响应正文；`downstreamBytesAfterOpen` 含同一时窗内其他页面请求和重连流量，不是音乐增量。`allSeatsMs` 为并发操作开始至六席界面断言通过的单次用时，包含自动化开销，不是出声延迟或 p95。该测试不能代替公网、手机扬声器、隔离整机出口或十桌配对验收。

### 三席离线回归

构建 Web 后，设置 `TEST_MONGODB_URI=mongodb://127.0.0.1:27017`，从项目根目录运行 `node --import tsx scripts/verify-netease.mjs coc7`。DND 另设 `AGENCY_DND_ROOT` 为已构建的模块仓绝对路径，可设 `AGENCY_DND_PREVIOUS` 为可信旧版 ZIP 绝对路径验证升级，再分别运行 `node --import tsx scripts/verify-netease.mjs dnd5e 2014` 和 `node --import tsx scripts/verify-netease.mjs dnd5e 2024`。各次串行占用 5372。脚本使用模拟元数据和音频，仅在随机本机库内安装模块，不访问网易云。

## English

API 1.60.0 / SDK 0.3.17. CoC7 1.25.0 and DND 1.13.0 support table music. Enable either source or both on the API server. **Neither requires a music account, any NetEase Cookie or the legacy CoC7 helper.** Leaving both unset keeps legacy mode. Restart all database writers together. Check `/api/v1/protocol` for `tables.music-v1` and the relevant source capability, and ensure the running module enables `tables.features.music=true`. Capabilities do not guarantee availability.

### Anonymous public NetEase access

Explicitly set `AGENCY_MUSIC_NETEASE=public` and check for `tables.music-netease-v1`. Anonymous means no personal login to NetEase. AgencyOS sign-in and a seat are still required.

1. During play, the current host opens 桌内配乐 → 展开歌单 → 网易云音乐. Use 关键词搜索 for a song or artist (up to 30 results), or choose 单曲 (song) or 公开歌单 (public playlist, up to 100 tracks shown) and enter its numeric ID or matching `music.163.com` link. If a link is not recognized, use the ID.
2. Review the title, artist, album and duration where available. Check tracks and press 添加所选. **The entire queue holds 30 tracks**, including existing and library tracks. 全选可添加 skips queued songs and fills only the remaining slots. Duplicates, insufficient space or a version conflict reject the whole batch. Preview again if the queue changes. For one song, 手动添加 also accepts its ID or link.
3. Select a track and press 播放本桌配乐. Each listener, including the host, opts in with 加入聆听. Browsers connect directly to the source; AgencyOS does not relay audio.

This is not an official commercial NetEase API. **A preview is metadata, not permission to play.** Import does not guarantee playback. Use only as authorized and respect rights and service terms. Subscription, payment or regional restrictions, removals, rate limits and upstream changes may prevent lookup or playback. The host's credentials and entitlements are never a fallback.

Client API (omit `/api/v1`; current host of an active table only): `POST /tables/{id}/music/netease` with `{kind: 'search' | 'playlist' | 'song', input: string}` previews without changing the queue. `PATCH /tables/{id}/music` with `{action: 'import', ids: string[], version, operationId}` atomically appends the selected NetEase song ID strings in order. Use the music summary's `version` and a new UUID. Retry an uncertain write with the same body and UUID.

Serve the site over HTTPS. Check that `media-src` permits `https://music.163.com` and HTTPS media redirects (`https://*.music.126.net` in the Chromium check). Range requests may use a different scheme on HTTP loopback pages. Test over HTTPS rather than relaxing mixed-content protection.

### Operator-managed library

Available since API 1.59.0 with `tables.music-library-v1`. Use **only operator-owned or licensed public media** cleared for group listening. Do not use subscriptions, private files or signed links. Seat checks gate URL issuance, not the public URL itself. Remove files at the origin to revoke public access. Use a separate HTTPS media host with correct MIME types, byte ranges, trusted TLS, no untrusted redirects and an appropriate `media-src` policy. The API never relays audio.

Set `AGENCY_MUSIC_CATALOG` to an absolute read-only UTF-8 JSON path outside the web root, using the example above. `license` is your confirmation, not a grant. Use one canonical HTTPS origin without a trailing slash, simple ASCII paths without queries or fragments, unique 1–18 digit positive IDs without leading zeros, and durations in seconds (0 < duration ≤ 86,400). Limit: 4 MiB, 1–10,000 entries. Restart all writers together. Never reuse IDs. Existing queue titles and durations are snapshots. Distribute the IDs separately; the host enters `library:10001`, starts playback and listeners opt in individually. Legacy numeric references are preserved but not resolved in library-only mode.

### Troubleshooting and rollback

If `AGENCY_MUSIC_NETEASE` has a nonempty value other than `public`, only a separately configured valid library remains available. Without one, additions and source requests stop rather than reverting to legacy mode. With public NetEase enabled or misconfigured, legacy CoC7 logins can only be cleared. Playback never falls back to host credentials.

In library-only mode, an invalid catalog disables additions and playback resolution (503). To suspend both sources temporarily, unset `AGENCY_MUSIC_NETEASE`, point `AGENCY_MUSIC_CATALOG` at an empty track list and restart all writers. Removing **both** settings restores legacy mode and invalidates newer consents. Prefer a UI-only rollback with the compatible server. Do not mix writers or downgrade the server binary against upgraded data.

### Local network check

For the separate offline three-seat regression, build Web, set `TEST_MONGODB_URI=mongodb://127.0.0.1:27017`, and run `node --import tsx scripts/verify-netease.mjs coc7`. For DND, set `AGENCY_DND_ROOT` to the absolute built module checkout and optionally `AGENCY_DND_PREVIOUS` to a trusted previous ZIP's absolute path. Replace `coc7` with `dnd5e 2014` or `dnd5e 2024`. Run serially on port 5372. Media and metadata are simulated; installation uses a random local database.

After building Web, run `python scripts/music-network.py` with Python 3.11+, Playwright Chromium, cryptography, the existing Node dependencies, local MongoDB on 27017 and free loopback ports 5371–5372. It uses temporary databases and generated audio pulses on a separate HTTPS origin. Each of six signed-in Chromium contexts uses the same downstream link, calibrated with two simultaneous downloads at each target (1 and 5 Mbps). The check includes a delayed listener, late join, concurrent chat and dice, disconnect, rejoin and pause. Switch bytes are application payloads; elapsed times include UI automation. This is not a machine-wide egress measurement, ten-table benchmark, physical phone or speaker check, public WAN test, or proof of third-party licensing.
