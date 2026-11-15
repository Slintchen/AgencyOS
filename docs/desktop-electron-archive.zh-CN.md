# AgencyOS 官方项目客户端

[English](desktop.md) | **简体中文**

首版使用 Electron、React、TypeScript，随安装目录携带与 Web 共用的界面资源，通过公开 API 连接服务器。它是联网客户端，不内置服务端或离线跑团数据库。

## 启动与打包

仓库根目录使用 Node.js 22+ 执行 `npm ci`。若 npm 禁止依赖安装脚本，执行 `node node_modules/electron/install.js` 下载锁定的官方运行环境，然后：

```powershell
npm run desktop
npm run desktop:package
```

Windows x64 输出为 `apps/desktop/dist/AgencyOS-win32-x64/AgencyOS.exe`。这是免安装目录，发布时须保留整个目录及许可证文件。首版尚未签名，未实现自动更新服务；本轮未验证 macOS／Linux 打包。

登录页选择三角机构／CoC7，以及玩家／总经理（守密人）身份，使用同一账户和 `/auth/login`；选择 GM 不会获得更高权限。客户端设置支持 HTTPS 服务器地址（本机回环地址可用 HTTP）、最大 12 MB 本地背景图、可见度与模糊，页面整体结构固定。偏好与图片副本保存在 Electron 的用户应用数据目录；不保存密码，会话仅限当前窗口。切换服务器会清理会话并重新载入本地界面。

默认连接 `https://trpg.farstar.live`。本地测试先启动现有 API，再将客户端服务器设为 `http://127.0.0.1:3001`。兼容服务器须允许 `agency://app` 来源；这仅是跨来源访问许可，不替代鉴权。新服务器通过 `/api/v1/protocol` 声明版本与能力。

## 实现边界

`apps/desktop/main.mjs` 管理窗口、本地文件和受限 IPC。界面运行在隔离环境中，关闭 Node 集成、开启上下文隔离，使用 `agency://app` 读取打包资源，不加载远程 JavaScript。背景图通过系统选择器选取，校验文件签名后复制到应用数据目录，并通过固定 URL 显示；不能输入 HTML、脚本或布局 CSS。

业务请求复用 `apps/web/src/api.ts`，三角机构实时通讯连接同一服务器公开的 `/socket.io`。NPC、音乐账户、聊天、掷骰、改卡和导出仍由服务端鉴权；本地 IPC 没有业务方法或数据库凭据。外部 HTTP(S) 链接交给系统浏览器，阻止界面导航到外部内容、创建有权限的新窗口或请求额外设备权限。

另见[公开接口兼容约定](api-compatibility.zh-CN.md)、[第三方教程](client-development.zh-CN.md)与[独立 PowerShell 客户端](../examples/powershell/README.zh-CN.md)。新业务必须先通过公开接口向第三方提供，再供官方客户端使用。
