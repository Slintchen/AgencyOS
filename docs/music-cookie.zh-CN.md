# 守密人网易云Cookie登录

[English](music-cookie.md) | **简体中文** · [开发指南](development.zh-CN.md) · [BGM部署](coc7-music.md)

Cookie登录是可选能力，不影响默认匿名BGM。守密人可以提供本人有权使用的网易云账号Cookie，平台按该账号已有权限请求音源。登录本身不会赠送VIP，也不会绕过曲目、地区或试听限制。

## 守密人操作

1. 启动自部署API Enhanced，为平台配置音乐服务地址和私有加密密钥。
2. 以本次调查的守密人身份登录AgencyOS，打开BGM面板中的音乐账号管理。
3. 在遮罩输入框粘贴本人的网易云Cookie并提交。不要把Cookie发到聊天、Issue、任务报告或导出文件；应用不会自动读取浏览器Cookie。
4. 服务端验证账号后才保存，守密人只能看到昵称、会员类型和登录状态，不能通过状态接口取回原Cookie。
5. 正常选择歌曲、播放，其他参与者仍需点击「加入聆听」。有效登录且具备相应授权时可返回完整VIP音源；普通账号登录并不等于拥有VIP，受限曲仍可能被上游拒绝。
6. Cookie过期后重新登录，或点击退出，删除平台保存的凭证。这里的退出不会注销原网易云网站或其他设备上的登录。

保存的账号属于当前AgencyOS GM，可用于其主持的多个调查，不会由其他守密人继承。玩家拿不到Cookie或账号昵称；获取音源时使用剧本所属守密人的账号，不使用请求音源的玩家凭证。

## 服务端配置

Cookie登录需要同时配置：

| 配置 | 含义 |
| --- | --- |
| `COC7_NETEASE_API_URL` | 管理员固定配置的API Enhanced地址，例如 `http://127.0.0.1:3004` |
| `COC7_MUSIC_COOKIE_KEY` | 恰好32个随机字节的base64编码，用于AES-256-GCM静态加密 |

密钥放服务端密钥存储或忽略的本地环境配置，不要使用 `VITE_` 前缀、打包进Web或提交Git。Cookie本身只应填在守密人登录表单，不放 `.env`。

本机PowerShell开发可用以下命令生成密钥文件，不输出密钥内容，并拒绝覆盖已有文件：

```powershell
node --input-type=module -e "import fs from 'node:fs'; import {randomBytes} from 'node:crypto'; fs.mkdirSync('.runtime/coc7',{recursive:true}); fs.writeFileSync('.runtime/coc7/music-cookie.key',randomBytes(32).toString('base64'),{flag:'wx'});"
$env:COC7_MUSIC_COOKIE_KEY = (Get-Content -LiteralPath .runtime/coc7/music-cookie.key -Raw).Trim()
$env:COC7_NETEASE_API_URL = 'http://127.0.0.1:3004'
npm run dev
```

已有密钥文件时直接读取，不要重新生成替换。文件仅授予服务端操作者访问。环境变量必须由平台API进程继承，配置变化后重启该进程；可选音乐服务仍按BGM文档单独管理。

缺少有效密钥或音乐服务配置时，不能登录音乐账号，匿名音乐仍可使用。更换或丢失密钥后，原加密Cookie无法继续使用，守密人需重新登录。若需要数据库恢复后保留登录能力，应将密钥与数据库分开备份。

## 客户端接口与音源刷新

账号接口均要求已登录的GM，只操作当前GM本人的凭证：

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | `/api/v1/coc7/music/account` | data内返回 `{configured,loggedIn,hasStored,account?:{nickname,vipType},checkedAt?,reason?}` |
| PUT | `/api/v1/coc7/music/account` | 接收 `{cookie}`，验证登录状态后加密保存 |
| DELETE | `/api/v1/coc7/music/account` | 删除本地保存的凭证，重复退出安全 |

替换登录失败不应清除原来有效的账号。明确登录失效与临时服务故障是不同状态；展示服务端净化后的状态／原因，允许重试，不把所有网络问题都当作Cookie过期。

`hasStored` 表示是否仍保存着加密凭证；即使缺少密钥或音乐服务配置，导致 `configured` 和 `loggedIn` 为false，该字段仍可为true。此时应保留「移除已保存登录」操作；DELETE仍可用，删除后返回 `hasStored: false`。

提交的是单行Cookie值，格式为 `name=value; name=value`，不含 `Cookie:` 请求头前缀或控制字符，最多16000字符。保存接口有限流，不要循环自动重试无效凭证。

音乐响应包含不敏感的 `sourceRevision`。客户端应将它与剧本／曲目ID一起作为音源缓存键，变化后重新获取音源；替换、退出或失效后，不能无限沿用旧缓存。音源接口仍校验剧本成员身份与网易云HTTPS域名白名单；使用已验证登录时，不再仅因付费标记拒绝音源，但空源、拒绝或仅试听仍不可播放。

## 凭证处理与验证边界

Cookie在MongoDB中加密存储，仅由平台服务端以POST JSON请求发往固定音乐服务，并绕过上游缓存；不会放在查询串、公共播放列表、聊天、导出或应用错误消息中。客户端提交后应清空遮罩输入，不写localStorage、sessionStorage或日志。非本机浏览器访问应使用HTTPS，音乐服务应保持可信和私有。

受控测试可以验证登录、加密存储、守密人隔离、会员音源接受、试听拒绝和过期处理；匿名音频已对实际服务验证。这些结果**不代表助手使用真实用户VIP Cookie登录过**，真实会员播放应由账号本人在界面输入并验证。最终可用性仍取决于网易云与账号实际授权。
