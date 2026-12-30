# 桌内配乐：管理员维护的公开曲库 / Operator-managed public library

适用于 API 1.59.0、SDK 0.3.17、CoC7 1.25.0 起的兼容服务。默认不开启。仅使用你拥有或获准公开发布、直连播放和多人同听的素材。**不要放入个人订阅、临时签名链接或需要保密的资源。** 平台按席位发地址，但公开链接本身不随离席失效。移除公开文件须在源站执行。不要让源站重定向到不受信任的域名。

## 设置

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
4. 登录后检查 `/api/v1/protocol` 同时有 `tables.music-v1` 和 `tables.music-library-v1`，模块正在运行且 `tables.features.music=true`。能力表示接口模式，不保证源站在线。KP 在桌内配乐添加 `library:10001`，点击播放；每位听众自行加入。曲目 ID 对照表由管理员提供；客户端不下载整份清单。改标题不改时长。旧版网易云项目保留原编号和顺序，不能在此模式下借用 KP 登录来取源。此模式不依赖网易云服务、个人账号或绑定。

## 故障与回退

- 清单启动时读取一次。文件不合法时 API 仍可用，日志提示 `Invalid AGENCY_MUSIC_CATALOG`，添加及取源返回 503，不会回退到其他提供方。未知编号返回 400。变更清单后重启；现有歌单保存添加时的标题和时长。更换媒体使用新编号，并移除旧项。
- 先备份。优先只回退客户端，保留兼容内核。临时停用直连可将配置指向一份空曲目清单并重启（故意进入上述不可用模式）。移除环境变量则退回旧的 CoC7 模式并使新授权代次失效；旧接口不会把 `library:` 项发给网易云。不要混用不同配置的写入者或直接降级到不理解这些记录的旧二进制。
## 本地网络验证

先构建当前 Web 生产包，再用仓库已有的 Node 依赖、Python 3.11+（Playwright、Chromium、cryptography）及本机 MongoDB（27017）执行 `python scripts/music-network.py`。需空闲的回环端口 5371 和 5372。脚本为每档新建随机测试库，在退出时清理；只使用自动生成的两种脉冲和短期测试证书，不调用外部音乐平台。

- 预览入口 5371 向 5372 转发。两条并发下载校准共享下行，实测速率须在标称 1、5 Mbps 的 95%～102%。页面入桌后开始计量；独立 HTTPS 音频不经过该入口。
- 1 名 KP 和 5 名玩家使用分开的 Chromium 上下文。验证自愿加入、单席媒体延迟、迟到、退出、音量、切歌时并发聊天与公开 D100、切断 WebSocket 后重订及暂停。媒体时钟从浏览器原生音频对象采样，不替换播放实现。
- `switchPayloadBytes` 只统计本次切歌的两类事件文本及响应正文；`downstreamBytesAfterOpen` 含同一时窗内其他页面请求和重连流量，不是音乐增量。`allSeatsMs` 为并发操作开始至六席界面断言通过的单次用时，包含自动化开销，不是出声延迟或 p95。该测试不能代替公网、手机扬声器、隔离整机出口或十桌配对验收。

## English

Opt-in since API 1.59.0 / SDK 0.3.17 / CoC7 1.25.0. Use **only operator-owned or licensed public media** cleared for group listening. Do not use subscriptions, private files or signed links. Seat checks gate URL issuance, not the public URL itself. Remove files at the origin to revoke public access. Use a separate HTTPS media host with correct MIME types, byte ranges, trusted TLS, no untrusted redirects and an appropriate `media-src` policy. The API never relays audio.

Set `AGENCY_MUSIC_CATALOG` to an absolute read-only UTF-8 JSON path outside the web root, using the example above. `license` is your confirmation, not a grant. Use one canonical HTTPS origin without a trailing slash, simple ASCII paths without queries or fragments, unique 1–18 digit positive IDs without leading zeros, and durations in seconds (0 < duration ≤ 86,400). Limit: 4 MiB, 1–10,000 entries. Restart all writers together. Never reuse IDs. Existing queue titles and durations are snapshots. Distribute the IDs separately; the host enters `library:10001`, starts playback and listeners opt in individually. No personal login is needed. Legacy numeric references are preserved but not resolved in library mode.

Invalid configuration disables additions and playback resolution (503) without falling back to another source. No configuration means legacy mode and invalidates the newer generation of consents. Prefer a UI-only rollback with the compatible server. Do not mix writers or downgrade the server binary against upgraded data. After building Web, run `python scripts/music-network.py` with Python 3.11+, Playwright Chromium, cryptography, the existing Node dependencies, local MongoDB on 27017 and free loopback ports 5371–5372. It uses temporary databases and generated audio pulses on a separate HTTPS origin. Each of six signed-in Chromium contexts uses the same downstream link, calibrated with two simultaneous downloads at each target (1 and 5 Mbps). The check includes a delayed listener, late join, concurrent chat and dice, disconnect, rejoin and pause. Switch bytes are application payloads; elapsed times include UI automation. This is not a machine-wide egress measurement, ten-table benchmark, physical phone or speaker check, public WAN test, or proof of third-party licensing.
