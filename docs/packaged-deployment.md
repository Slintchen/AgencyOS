# Packaged updates for an existing Linux installation

**English** | [简体中文](packaged-deployment.zh-CN.md)

Use this procedure for the existing systemd installation with `triangle-agency-api.service` and `triangle-agency-web.service`. For a new installation, see the [deployment guide](deployment.md). For an upgrade across Module SDK `0.3.0`, first review [sheet migration and rollback](sheet-migration.md). The release package contains the platform source, built API and Web, and pinned server-side rule files. Keep it in private transfer storage and serve only `apps/web/dist`.

Run the platform contract checks before packaging a reviewed commit. Use Node 22+, Git and tar on the build machine.

```powershell
npm run release:pack -- <full-commit>
```

The packer builds from the specified Git commit in a temporary checkout and writes a `.tar.gz` with an adjacent SHA-256 record under `.runtime/releases/`. To reduce transfer size on an existing installation, add `--reuse-fonts` when the fonts are unchanged. That package verifies that the installed fonts match the commit. If the fonts changed, build and transfer the full package.

Transfer the whole archive privately, then verify its SHA-256 against the build record before extracting. Use the installed service account for extraction and dependency installation. Set the following values to match the existing units and their environment.

```bash
root=/opt/triangle-agency
commit='<full-commit>'
archive='/path/to/triangle-agency-release.tar.gz'
archive_sha256='<sha256-from-build-record>'
env_file=/etc/triangle-agency/triangle-agency.env
database='<application-database-name>'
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

Preparation verifies staged file hashes and records the live API and Web versions. Activation stops those two units, saves a BSON snapshot of the named application database and the previous program, and starts the candidate. It checks MongoDB and the readiness of both rules modules via the API health endpoint, the advertised contract version and the exact Web index contents. The proxy, database process, music service and secret configuration stay in place. The previous Web's hashed assets remain available during the transition. Verify the public HTTPS origin and the affected workflows after activation.

Run `run_release rollback` to restore the previous program, including after an interrupted switch. A failed activation attempts this restoration automatically. Keep the staged directory, operator scripts and `runtime/backup-release-<commit>` together until the release is accepted. The backup contains private application data and belongs on the server. Program rollback preserves the live database. Plan database restoration separately if a future release introduces a data migration.

When reverting to a version that predates CoC7 combat reservations, the release script removes the internal reservation fields and rejected-start markers while the API is stopped. Committed battles, their pending effects and messages, and scenario progress are preserved. Uncommitted starts can be retried. If this compatibility step fails, the release script keeps the legacy API stopped and allows the rollback to be retried.
