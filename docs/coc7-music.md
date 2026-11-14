# 调查背景音乐

## 使用

KP 在调查现场右栏粘贴网易云歌曲链接或数字 ID，添加至本剧本播放列表，再选择歌曲并播放／暂停。每位参与者自行点击「加入聆听」；浏览器可能仍要求点击音频控件的播放按钮。音量和退出聆听只影响本机，KP 的选曲、播放状态与单曲循环保存在 MongoDB `coc7Music`。

调查进行中只有本剧本 KP 能修改队列或播放状态，参与者只能读取并自行开关声音。调查结束后面板暂停声音并只读。队列最多30首，操作具有版本检查与UUID去重。网络轮询和客户端时钟校准用于大致对齐播放位置，不是录音或逐帧同步系统。

## 可选开源音乐服务

适配项目为 [NeteaseCloudMusicApiEnhanced/api-enhanced](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced)。它提供自部署 Node 服务；本项目只调用匿名 `/song/detail` 与 `/song/url/v1?level=standard`，不传网易云账号、密码、Cookie、解灰或解锁参数。不复制或改造其实现，也不将依赖加入主项目。原 [Binaryify GitHub 仓库](https://github.com/Binaryify/NeteaseCloudMusicApi)已归档，不能假设有永久稳定的公共 API。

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

未配置开源服务时，面板明确标注「网易云公开外链」，只构造官方固定的 `music.163.com/song/media/outer/url`；这是兼容回退，不冒充开源API接入。外链本身可能无音源，无法保证所有ID可播。开源服务已配置但返回受限、试听、空源或错误时，明确提示更换曲目，不绕限制。

返回的音乐源只接受网易云固定域名 `music.163.com`、其子域及 `*.music.126.net`，并升级为 HTTPS。服务端不代理音频、不读取任意用户URL。只有已加入本调查的成员可以获取本剧本队列内歌曲的临时源地址。

## 已验证曲目与边界

2026-11-14 本机匿名开源 API 查询：`1963390642`，**纯音乐 - Canon In D Major (钢琴)**，艺术家**小xi**。返回 `fee=0`、`payed=0`、`freeTrialInfo=null`，完整长度171102ms；对返回CDN源使用HTTPS Range请求，收到206、`audio/mpeg`与ID3音频头（512字节），确认不是HTML／404。可用性仍由音乐平台、地域和版权状态决定，不作为长期可用承诺。

音乐不会写入角色卡或掷骰记录。现代浏览器的音频自动播放限制、用户本机静音与网络状况由各参与者本地处理。歌曲本身的权利不因本项目GPL软件许可而改变。
