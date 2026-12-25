# 独立 PowerShell 7 客户端

[English](README.md) | **简体中文**

`AgencyClient.ps1` 使用 PowerShell 7 和 .NET `HttpClient` 实现 HTTP／JSON、不透明 Bearer 会话登录／退出、错误和文本／二进制下载，不导入 JavaScript、官方前端或数据库库。可安装 PowerShell 7 在 Windows、macOS、Linux 使用；本轮实测为 Windows PowerShell 7.6.9。

```powershell
. ./examples/powershell/AgencyClient.ps1
$client = New-AgencyClient 'https://your-server.example/api/v1'
$protocol = Invoke-AgencyRequest $client GET '/protocol'
$password = Read-Host '密码' -MaskInput
try {
  $user = Connect-Agency $client 'you@example.com' $password
  $cards = Invoke-AgencyRequest $client GET '/coc7/characters'
} finally {
  Disconnect-Agency $client
  Remove-Variable password
}
```

不要把客户端对象或密码写入日志。示例不保存磁盘凭据、不自动重试；持久登录需自行接入系统安全存储。Socket.IO 实时事件需兼容库／协议实现，本示例使用公开 REST 历史与轮询，不将裸 WebSocket 冒充 Socket.IO。

`workflow.ps1` 会真实执行两套规则的玩家／GM 流程（使用标准 `/ta/...` 与 `/coc7/...` 路径），包括自定义武器、审卡、掷骰、私聊、导出，**会创建数据**。推荐运行 `npm run verify:independent-client`，自动准备随机命名的隔离数据库、服务和临时账号，结束后仅删除本次测试库，不访问线上服务器。手动连接自备隔离服务时，设置 `AGENCY_API_BASE`、`AGENCY_GM_EMAIL`、`AGENCY_GM_PASSWORD`、`AGENCY_PLAYER_EMAIL`、`AGENCY_PLAYER_PASSWORD`；玩家邮箱必须尚未注册。不要把凭据放进参数或提交仓库。

工作流还会玩一个它没有任何专门代码的规则模块：`GET /modules` 列出运行中、使用平台通用桌流程的模块时（验证脚本会安装 [`examples/modules/dice-chat`](../modules/dice-chat/README.zh-CN.md)），只通过 `/tables` 和 `/dice/rolls` 发起一张私人桌、用密码报名、开始、聊天、以两种可见性自由掷骰并在聊天和掷骰记录中核对、最后结束。模块声明了角色卡时（`GET /modules` 的 `sheets`，格式 1），这一段还只凭声明建一张入座种类的卡、带着它报名，并以主持人身份读取桌上的卡。声明允许时，它还修改玩家能改、类型可以通用处理的第一个字段（整数、数字、布尔、文本；并确认过期的 `version` 被拒绝），以及执行卡在这张桌上提供的第一个不针对列表行的动作。这两步在声明中都是可选的，没有时跳过；只有 `AGENCY_GENERIC_MODULE` 指定了这个模块时（验证脚本对样例模块就是这样）才必须完成。服务端提供 NPC 座位（契约 1.15.0，`sheets.npc-seats-v1`）且有种类标为 `hostSeat` 时，主持人还会建一张这种卡并放到桌上（`POST /tables/{id}/sheets`；玩家这样做被拒绝），并在 `Table.npcs` 里、以及以 `seat` 为 `npc` 在桌上的卡里核对它，玩家也能读到。服务端在桌结束时留卡（`sheets.snapshots-v1`）时，结束后主持人读取入座各卡的副本（带 `snapshot`、没有可改字段），给 NPC 改名后确认副本没有变化，玩家读不到副本。`AGENCY_GENERIC_MODULE` 指定必须存在的模块；不设置时使用任意一个这样的模块，没有就跳过这一段。

服务端提供场景频道（契约 1.25.0，`tables.scene-chat-v1`）且模块参与时，工作流再开一张分队桌：玩家只读到自己所在场景的消息和掷骰，换场景后旧场景的记录不再返回，主持人可按场景筛选，向不在场的场景发言被拒绝。随后第二名玩家改换阵营，阵营频道这时才开放，双方各自只读到本阵营的消息。服务端支持地图棋子使用内置素材时（契约 1.26.0，`tables.pack-pawns-v1`），其中一个场景会带这样的棋子：脚本下载素材包，按配方找到对应的部件文件，确认主持人和玩家读到的配方与发布时一致，并确认其他素材包的配方被拒绝。`AgencyClient.ps1` 为频道提供三个函数：

```powershell
$channels = Get-AgencyChannel $client $tableId                          # 当前能用的频道
$page = Get-AgencyTableHistory $client $tableId -Scene $channels.scenes[0].id  # 也可用 -Faction、-TableOnly、-Kind rolls、-Before
$null = Send-AgencyTableMessage $client $tableId '小声说' -Scene $channels.scenes[0].id
if ($channels.factionChat) {
  $null = Send-AgencyTableMessage $client $tableId '只给本阵营' -Faction $channels.factions[0].name
}
```

不带 `-Scene` 或 `-Faction` 的消息会发到全桌。发送被拒绝时不会改发全桌，请重新读取频道后由用户选择。

服务端提供 `tables.scenario-adapters-v1` 时，通用桌示例还要求 `studio.launch: "generic"`。保存前，脚本向 `POST /scenario-studio/check` 发送示例稿，确认回执只有 `module` 和 `valid`，并比对检查前后的主持草稿列表。这项主动检查会发送主持笔记，不能对用户工程自动执行。

工作室和 `tables.scenario-resources-v1` 可用时，主持人发布私有稿，用发布号 `scenarioReleaseId` 开桌。玩家先读到公开地图说明，切章后改为线索，不能读到秘密人物资料和地图模板。模块支持沙盘、服务端提供事件和 `tables.tactical-setup-v1` 时，主持人还在招募期将测试玩家的卡绑定到 `hero`。`PUT /tables/{id}/tactical-setup` 只提交当前章节的 `resourceId`、角色位绑定和两个当前版本号。开桌后事件让绑定的棋子转向，目击者能看到对白，但收不到动作定义和主持备注。

服务端提供 `tables.scenario-releases-v1`（契约 1.36.0）时，主持人先推进甲桌剧情，再修改同一份原稿并重新发布。脚本通过 `GET /scenario-studio/releases?module=…&draftId=…&limit=1` 查询发布记录，把 `nextBefore` 作为下一页的 `before`，并确认玩家看不到主持人的版本摘要。乙桌选新版，丙桌重开旧版，均从各自首章、进度 `version: 0` 开始；甲桌仍在旧版第二章。携带同一 `operationId` 原样重试 `POST /tables` 会返回乙桌；只改 `scenarioReleaseId` 会得到 409，因此丙桌使用新的操作编号。

流程不导入 `apps/web` 或 JS 示例。Node 只负责测试夹具的服务启动和服务端创建 GM；登录、建卡、报名、聊天、掷骰、结束等业务全由 PowerShell 经 HTTP 完成。消息通过接收方读取并检查，文本与 JSON 导出也实际验证。单独使用 `AgencyClient.ps1` 不需要 Node。

原创示例遵循 [MIT 许可](../LICENSE)，不适用仓库的 AGPL；使用公开协议并不要求采用本示例代码。
