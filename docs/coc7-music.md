# 调查背景音乐

## 先看面板标题

默认仍用「调查背景音乐」。管理员可配置[授权曲库或网易云公开匿名访问](music-library.md)，开启[「桌内配乐」面板](coc7-play.zh-CN.md#table-music)。曲库用 `library:10001` 形式添加；显式设置 `AGENCY_MUSIC_NETEASE=public` 后还可搜索、预览单曲或导入公开歌单。两者可并用，均无需网易云 Cookie。安装下方旧版辅助服务不会开启新面板。预览不代表取得播放许可或保证可播。

新面板中，「本桌播放中」只表示 KP 已启动配乐。想听的人（包括 KP）需点「加入聆听」，再看「本机」提示。浏览器拦截时点「点击恢复播放」；回网后先等状态核对。直连失败不会改走平台代理，缺少本人许可不能借用 KP 的权益。新旧客户端共用歌单，不共享播放权。

## 旧版使用

KP 在调查现场右栏粘贴网易云歌曲链接或数字 ID，添加至本剧本播放列表，再选择歌曲并播放／暂停。每位参与者自行点击「加入聆听」；浏览器可能仍要求点击音频控件的播放按钮。音量和退出聆听只影响本机，KP 的选曲、播放状态与单曲循环保存在 MongoDB `coc7Music`。

以下部署说明仅适用于 CoC7 旧版入口。个人登录不代表其他参与者获得播放权，账号配置见 [English](music-cookie.md)／[中文说明](music-cookie.zh-CN.md)。

调查进行中只有本剧本 KP 能修改队列或播放状态，参与者只能读取并自行开关声音。调查结束后面板暂停声音并只读，旧入口也不再签发音源（`409 COC_MUSIC_CLOSED`）。队列最多30首，操作具有版本检查与UUID去重。网络轮询和客户端时钟校准用于大致对齐播放位置，不是录音或逐帧同步系统。

## 可选开源音乐服务

适配项目为 [NeteaseCloudMusicApiEnhanced/api-enhanced](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced)。它提供自部署Node服务。平台默认匿名获取歌曲信息与标准音源；守密人主动登录后，使用POST JSON传递Cookie来验证 `/login/status` 并请求 `/song/url/v1`，不把Cookie拼入URL，也不传解灰或解锁参数。不复制或改造其实现，也不将依赖加入主项目。原 [Binaryify GitHub 仓库](https://github.com/Binaryify/NeteaseCloudMusicApi)已归档，不能假设有永久稳定的公共API。

当前验证使用 npm 正式包 `@neteasecloudmusicapienhanced/api@4.41.1`，隔离安装于忽略的 `.runtime/coc7-music`，需要 Node.js 与 npm。该服务启动时会依其自身实现生成匿名临时身份，不是用户登录凭证。第三方依赖保留各自许可。

在项目根目录通过当前 PowerShell 执行：

```powershell
& .\scripts\coc7-music.ps1 install
& .\scripts\coc7-music.ps1 start
& .\scripts\coc7-music.ps1 status
$env:COC7_NETEASE_API_URL='http://127.0.0.1:3004'
# 然后启动／重启平台 API，使其继承此环境变量。
# 停止可选音乐服务：
& .\scripts\coc7-music.ps1 stop
```

只监听 `127.0.0.1:3004`，不暴露到局域网或公网，不需要 Docker。安装使用 `--ignore-scripts`，不运行依赖生命周期脚本；启动日志位于运行目录。启动／停止脚本校验进程身份，不会停止占用端口的其他程序。若手动配置远程自有服务，环境变量必须是管理员确认的固定可信基址，不能由玩家输入。

未配置开源服务时，面板明确标注「网易云公开外链」，只构造官方固定的 `music.163.com/song/media/outer/url`；这是兼容回退，不冒充开源API接入，也不支持Cookie登录。外链本身可能无音源，无法保证所有ID可播。开源服务已配置但返回受限、试听、空源或错误时会明确报错；已登录账号仍须具备相应曲目权限，不绕限制。

返回的音乐源只接受网易云固定域名 `music.163.com`、其子域及 `*.music.126.net`，并升级为 HTTPS。服务端不代理音频、不读取任意用户URL。只有已加入本调查的成员可以获取本剧本队列内歌曲的临时源地址。

## 已验证曲目与边界

2026-11-14 本机匿名开源 API 查询：`1963390642`，**纯音乐 - Canon In D Major (钢琴)**，艺术家**小xi**。返回 `fee=0`、`payed=0`、`freeTrialInfo=null`，完整长度171102ms；对返回CDN源使用HTTPS Range请求，收到206、`audio/mpeg`与ID3音频头（512字节），确认不是HTML／404。可用性仍由音乐平台、地域和版权状态决定，不作为长期可用承诺。

音乐不会写入角色卡或掷骰记录。现代浏览器的音频自动播放限制、用户本机静音与网络状况由各参与者本地处理。歌曲本身的权利不因本项目软件许可而改变。

Cookie会员链路通过受控上游验证，不代表已使用真实用户会员账号实测；真实会员曲目需用户在界面中自行登录验证。凭证仅在平台服务端加密保存，退出只删除本平台记录，不注销网易云其他端。客户端使用 `sourceRevision` 识别账号变更并重新取音源。
