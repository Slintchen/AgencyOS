# Dice! 独立骰娘

骰娘运行在用户自己的设备上。平台导入 JSON 连接包，团长在桌内选用一个骰娘。连接器主动通过 HTTPS 轮询平台，Dice! 运行时只监听本机 `127.0.0.1`。

已验证 Windows x64、Node.js 24.19.0、官方 Dice! v2.6.5 x64 核心。连接器要求 Node.js 22 或更新版本。Linux、macOS 自建运行时可实现文末协议接入，附带原生宿主当前支持 Windows x64。

## 本地安装

### 已编译运行包

本项目本地交付包位于 `release/dice-standalone-kit.zip`。安装 Node.js 22 或更新版本后，解压到骰娘设备的独立目录，在该目录执行下列命令。初始化会生成随机本机密码、平台连接包与配置。

```powershell
node runtime/setup.mjs http://127.0.0.1:3001 "我的 Dice!"
```

远程平台将地址替换成其 HTTPS 地址。将生成的 `connection.json` 导入平台，并在桌内选用。分别在两个终端运行下列命令，保持两个进程运行。

```powershell
node runtime/server.mjs runtime-config.json
```

```powershell
node dice-bridge-connector.mjs connector-config.json
```

运行包中的配置包含绝对路径。移动目录后，应同步更新 `runtime-config.json` 的路径。运行包附带宿主源码、构建脚本、JSON 头文件及许可证。`vendor/Dice-v2.6.5-source.zip` 为官方核心对应版本源码。

### 从源码构建

1. 从 Dice! 官方发布页取得 `w4123.Dice.windows.amd64.dll`，放入独立运行目录。保留 Dice! 的 AGPL-3.0 许可证与对应源码获取地址。
2. 使用 Visual Studio C++ x64 工具构建本项目宿主，`DiceSource` 指向 Dice! 源码目录，供编译器读取 `Dice/json.hpp`。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File examples/modules/dice-chat/runtime/build.ps1 -DiceSource .runtime/dice-source -OutputDirectory .runtime/dice-standalone
```

3. 在独立运行目录创建 `runtime-config.json`。所有路径替换成该设备的实际绝对路径，密码设置为随机的 16 字符以上字符串。

```json
{
  "hostExecutable": "D:/Dice/dice-host.exe",
  "coreLibrary": "D:/Dice/w4123.Dice.windows.amd64.dll",
  "dataRoot": "D:/Dice/data",
  "coreEncoding": "ansi",
  "port": 3210,
  "password": "replace-with-a-random-runtime-password"
}
```

4. 启动运行时，再生成平台连接包。

```powershell
node examples/modules/dice-chat/runtime/server.mjs D:/Dice/runtime-config.json
node examples/modules/dice-chat/dice-bridge-connector.mjs init http://127.0.0.1:3001 "我的 Dice!"
```

生成命令在当前目录写入 `connection.json` 和 `connector-config.json`。远程平台填写其 HTTPS 地址。已有文件会使生成命令停止，应在新的连接目录生成新凭据。

5. 修改 `connector-config.json` 的 `diceWebUiPassword`，使其与运行时密码一致。默认本机接口为 `http://127.0.0.1:3210/api/commander`。
6. 平台进入通用团桌的聊天页，展开「Dice! 独立骰娘」，导入 `connection.json`。普通用户默认导入个人骰娘，平台 GM 可选择「发布全局骰娘」。团长在「本桌使用的骰娘」中选用。
7. 在骰娘设备启动连接器。

```powershell
node examples/modules/dice-chat/dice-bridge-connector.mjs connector-config.json
```

聊天中发送 `/r d6`、`/rh d100`、`/st 力量80` 或 `.ra 力量`。连接器把开头的 `/` 转换为 Dice! 的 `.`。普通公开文本也交给 Dice! 处理。Dice! 的角色数据保存在独立运行目录中。

## 权限与数据

- 个人骰娘只能由上传者选用于其主持的桌，同桌玩家共用所选骰娘。平台 GM 发布的全局骰娘可由其他团长选用。
- 每桌只有一个已选骰娘。绑定从当前最新公开消息之后开始，旧历史保留在平台。
- 全局骰娘通过同一个连接器处理明确绑定的多张桌，虚拟玩家 ID 按桌隔离。
- 桥接凭据仅允许读取已绑定桌的公开文字和提交当前请求的回复。返回字段只有请求 ID、消息 ID、桌 ID、发言者 ID、显示名、公开文字及时间。
- 私聊回复的接收人由服务端固定为触发消息的作者。历史读取和 Socket.IO 推送都执行相同的可见性规则。
- 切换骰娘、撤销连接、结束桌、个人骰娘上传者失去主持权限，都会使旧请求失去提交权限。全局发布者失去平台 GM 角色后，该全局骰娘停止服务。
- 连接包含平台桥接密钥，应按凭据保管。Dice! 本机密码仅存于骰娘设备的配置文件。平台保存桥接密钥的 SHA-256 摘要。
- 运行时注册本地消息回调，允许当前虚拟桌和当前触发玩家的输出。其他目标的输出被丢弃。宿主保留专用内部身份执行发送队列屏障与保存。

## 失败恢复与撤销

连接器通过 Ctrl+C 停止。运行时通过 Ctrl+C 等待当前命令完成后保存并退出。重新启动时使用相同的配置和数据目录。每个目录运行一个连接器或运行时实例，PID 锁防止重复启动。

连接器在本地保存尚未提交的结果，平台先保存不可变回复，再用固定操作 ID 投递。Dice! 运行时按请求 ID 保存执行日志，同一请求重试读取原结果。执行过程中崩溃且结果尚未落盘时，运行时保留未完成记录并停止自动重掷。操作者检查独立 Dice! 状态后，在平台切换到内置掷骰，再重新选用骰娘，建立新的消息处理边界。

平台桌内撤销按钮会使该骰娘的全部绑定失效。轮换凭据时，在新目录生成连接包，导入后重新绑定桌，再撤销旧连接。

运行目录中的 `agencyos-requests` 保存恢复所需的公开请求与骰娘回复，其中可能包含私骰结果。仅向骰娘操作者开放该目录。连接包、密码、数据目录和日志应排除在源码提交与分发包之外。

## 自建兼容运行时

连接器调用本机 HTTP Digest 认证的 `POST /api/commander`。传入的请求具有稳定 UUID，运行时应按该 ID 持久化去重。消息中的 ID 是十进制字符串，平台只提供公开文本。

```json
{
  "mode": "agencyos",
  "requestId": "2b4cd3d2-d694-4aa0-850a-5d43a032175c",
  "message": {
    "uid": "1234567890123",
    "gid": "2345678901234",
    "nick": "测试玩家",
    "fromMsg": ".rh d100"
  }
}
```

回复必须显式标注可见性。

```json
{
  "code": 0,
  "protocol": "agencyos.dice/v1",
  "requestId": "2b4cd3d2-d694-4aa0-850a-5d43a032175c",
  "outputs": [
    { "visibility": "private", "text": "测试玩家暗骰 D100=37" },
    { "visibility": "table", "text": "测试玩家进行了一次暗骰" }
  ]
}
```

无回复使用空 `outputs`。每次请求最多 32 条平台消息，每条上限 2000 个 UTF-16 代码单元，连接器对长回复分段。超限或缺少可见性的返回会导致请求失败。执行失败返回 `code: -1`，连接器停止并提示检查运行时日志。

当前原生宿主使用 DiceDriver ABI 加载核心，已验证官方 v2.6.5 Windows x64 DLL。兼容修改版可以使用相同 ABI，或直接实现上述 HTTP 协议。原生 ABI 的延迟异步脚本回复可能超出当前同步请求窗口，此类扩展需使用显式请求关联协议。

## 验证

```powershell
node --import tsx --test apps/server/test/dice-chat-bridge.test.ts
$env:DICE_RUNTIME_CONFIG = '.runtime/dice-standalone/runtime-config.json'
node --import tsx --test apps/server/test/dice-chat-bridge.test.ts
```

第一条运行平台权限、公私投递和连接器测试。设置变量后再运行会额外连接本机真实 Dice!，验证 `/r`、`/rh`、`/st`、`/ra` 以及平台角色卡完整性。测试使用随机独立数据库并在结束时清理。

Dice! 官方源码及发布页 https://github.com/Dice-Developer-Team/Dice


