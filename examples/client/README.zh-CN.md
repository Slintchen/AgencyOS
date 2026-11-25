# 最小HTTP客户端示例

[English](README.md) | **简体中文** · [接入教程](../../docs/client-development.zh-CN.md)

需要Node.js 22+，无额外依赖。先启动平台API，再在仓库根目录运行：

```powershell
node examples/client/demo.mjs --public
```

此模式只读健康状态和OpenAPI路由目录。连接其他地址时：

```powershell
$env:API_BASE = 'http://127.0.0.1:3001/api/v1'
node examples/client/demo.mjs --public
```

用本人拥有的账号验证登录：

```powershell
$env:AGENCY_EMAIL = Read-Host '账号邮箱'
$env:AGENCY_PASSWORD = Read-Host '密码' -MaskInput
try { node examples/client/demo.mjs }
finally { Remove-Item Env:AGENCY_EMAIL, Env:AGENCY_PASSWORD }
```

登录示例读取角色身份和当前可见的CoC卡数量，最后撤销自己的会话；不会建卡、报名或发消息，但会创建／撤销一次登录会话。默认API端口是3001，不是某次开发预览的临时端口。

`client.mjs` 导出AgencyClient和AgencyError，支持JSON、FormData、取消请求及明确的文本／字节响应。接入方自行处理权限界面、版本冲突、安全存储、轮询与原请求重试。这是教学传输示例，不是生产SDK；发行客户端应使用平台安全存储与适当的超时策略。原创示例代码遵循[MIT许可](../LICENSE)，不适用仓库的AGPL。
