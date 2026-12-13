# 现有 Linux 服务的打包更新

[English](packaged-deployment.md) | **简体中文**

此流程适用于已有 `triangle-agency-api.service` 和 `triangle-agency-web.service` 的 systemd 部署。首次安装见[部署指南](deployment.zh-CN.md)。跨模块 SDK `0.3.0` 升级前，先看[角色卡迁移与回滚](sheet-migration.zh-CN.md)。发布包包含平台源码、已构建的 API 和 Web，以及固定版本的服务端规则资料。用私有渠道传输发布包，并仅对外提供 `apps/web/dist`。

先对选定的提交运行平台契约检查。打包机需要 Node 22+、Git 和 tar。

```powershell
npm run release:pack -- <完整提交号>
```

打包工具从指定 Git 提交在临时目录构建，将压缩包及 SHA-256 校验记录写入 `.runtime/releases/`。已有部署且字体没有变动时，可加 `--reuse-fonts` 减少传输体积。部署准备阶段会校验线上字体是否与指定提交一致。字体有变动时，使用完整发布包。

私下传输整个压缩包，解压前用构建记录核对 SHA-256。用现有服务账号解压并安装依赖。以下变量应与现有服务和环境配置一致。

```bash
root=/opt/triangle-agency
commit='<完整提交号>'
archive='/path/to/triangle-agency-release.tar.gz'
archive_sha256='<构建记录中的SHA-256>'
env_file=/etc/triangle-agency/triangle-agency.env
database='<应用数据库名>'
service_user=ubuntu
node="$root/runtime/node/bin/node"
stage="$root/runtime/release-$commit"
ops="$root/runtime/ops-$commit"

set -e
printf '%s  %s\n' "$archive_sha256" "$archive" | sha256sum --check
sudo -u "$service_user" mkdir -m 700 -- "$stage"
sudo -u "$service_user" tar -xzf "$archive" --no-same-owner -C "$stage"
sudo -u "$service_user" env PATH="$(dirname "$node"):$PATH" \
  npm --prefix "$stage" ci --omit=dev --ignore-scripts --no-audit --no-fund
sudo mkdir -m 700 -- "$ops"
sudo install -m 600 "$stage/scripts/release/deploy.mjs" "$stage/scripts/release/manifest.mjs" "$ops/"

run_release() {
  sudo flock -n "$root/runtime/release.lock" "$node" "$ops/deploy.mjs" \
    "$1" "$root" "$commit" "$env_file" "$database"
}

run_release prepare
run_release activate
```

准备阶段校验发布文件并记录线上 API 和 Web 版本。切换阶段暂停 API 和 Web，备份原程序与指定数据库的 BSON 快照，再启动新版并检查数据库和两套规则模块的就绪状态、公开契约版本和网页入口内容。原反代、数据库进程、音乐服务和密钥配置继续沿用，上一版哈希命名的 Web 资源在过渡期间仍可访问。切换后检查公网 HTTPS 和本次涉及的业务路径。

切换失败时脚本会尝试自动恢复旧程序，也可以用 `run_release rollback` 恢复，包括切换被中断的情况。验收前保留暂存目录、运维脚本和 `runtime/backup-release-<commit>`。备份含私有应用数据，保留在服务器受限目录中。程序回滚保留当前数据库。未来版本若涉及数据迁移，需另行制定数据库恢复方案。

回滚到尚未支持 CoC7 开战占位的版本时，发布脚本会在 API 停止期间清理内部占位字段和已拒绝的开战标记。已落库的战斗及其待处理效果、消息和剧本进度会保留，未落库的开战可重试。如果兼容处理失败，旧版 API 会保持停止，回滚可以重试。
