# 剧本仓五分钟同步（Linux / systemd）

商店 API 只读 `AGENCY_SCENARIO_STORE`。可选的独立任务每逢整五分钟拉取 `Slintchen/AgencyOS-Scenario-Store` 已审核的 `main`。GitHub 部署密钥不交给 API、浏览器或剧本作者。前端的自动刷新独立于同步任务，已打开的详情仍绑定原修订号。

## 准备

1. 以独立系统用户 `agency-store-sync` 运行，禁止交互登录。私有主目录 `/var/lib/agency-store-sync` 权限 0700；由该用户执行 `git init --bare /var/lib/agency-store-sync/store.git`。另建**专用空目录** `/var/lib/agency-store-catalog`，属主为该用户，组为 API 所在组，权限 2750（setgid 使后续文件继承只读组）。不要与人工维护的快照混用。
2. 由管理员在服务器上单独生成 Ed25519 密钥，仅将公钥注册为剧本仓 **read-only deploy key**。`/etc/agency-store-sync/` 设为 `root:agency-store-sync` 0750，私钥 `id_ed25519` 同属组 0640。通过可信渠道核对 GitHub SSH 主机公钥，将 `[ssh.github.com]:443` 的记录存入该目录的 `known_hosts`。不要关闭主机验证。若更换仓库须同步修改服务的远端地址及部署密钥。
3. 在构建机完成服务端构建后执行下面命令。同步程序使用与应用相同的 `catalog()` 解析器，每次升级工程格式或校验逻辑时重新打包。可用 `node --test scripts/store-sync/sync.test.mjs` 在 Linux 临时仓验证。

```sh
node -e "require('esbuild').buildSync({entryPoints:['scripts/store-sync/sync.mjs'],outfile:'.runtime/store-sync/sync.cjs',platform:'node',target:'node22',bundle:true,format:'cjs'})"
```

## 启用与回退

- 在服务器 `/usr/local/lib/agency-store-sync/` 放置由 root 管理的 Node 22+ 可执行文件 `node` 和 `sync.cjs`。将本目录的 `.service`、`.timer` 复制到 `/etc/systemd/system/`。执行 `systemctl daemon-reload`、`systemctl start agency-store-sync.service`，核对 `journalctl -u agency-store-sync.service` 以及 API 用户对 `current/scenarios` 的读权限。
- 首次成功后，将 API 的 `AGENCY_SCENARIO_STORE` 指向 `/var/lib/agency-store-catalog/current`，保留其他环境变量，重载 systemd 并重启 API 一次。执行 `systemctl enable --now agency-store-sync.timer`。查看 `systemctl list-timers agency-store-sync.timer`；需要立即同步时启动同一个 service，不要并行直接运行脚本。
- 仓库仅允许常规 `scenarios/<slug>/{manifest.json,project.json,cover.png}` 文件。清单上限 8 KiB，工程 100 MiB，封面 2 MiB，总计 1 GiB；缺少或无法解码的封面按商店规则回退为默认标志。网络失败、空目录、非法路径、无效工程或清单会阻止整批切换。修复后下一轮重试。只保留当前和上一成功快照；不要将其他内容放入同步目录。
- 回退：`systemctl disable --now agency-store-sync.timer`，等正在运行的任务结束，再将 API 的路径改回旧快照，重载并重启 API。永久停用时从 GitHub 删除对应部署公钥。
