import { useState, useEffect, useRef } from "react";
import { getToken } from "../../api";
import {
  github,
  platform,
  seal,
  unlock,
  type Vault,
  type Category,
  type StorageProvider,
} from "./providers";
import "./sync.css";

type Props =
  | { kind: "settings"; read?: never; restore?: never; disabled?: never }
  | {
      kind: Category;
      read: () => Promise<string>;
      restore: (data: string) => Promise<void>;
      disabled?: boolean;
    };
const vaultKey = "agencyos.sync.vault.v1";
function readVault(): Vault | null {
  try {
    return JSON.parse(localStorage.getItem(vaultKey) || "null");
  } catch {
    return null;
  }
}
export function SyncPanel({ kind, read, restore, disabled }: Props) {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [vault, setVault] = useState(readVault);
  const [git, setGit] = useState<StorageProvider>();
  const [repo, setRepo] = useState(vault?.repo ?? "");
  const [destination, setDestination] = useState(
    kind === "settings" || vault || !getToken() ? "github" : "platform",
  );
  const [busy, working] = useState(false);
  const [status, message] = useState("");
  const [error, fail] = useState("");
  const label = kind === "studio" ? "剧本" : "地图";
  const provider = destination === "github" ? git : platform;
  async function run(task: () => Promise<string>) {
    working(true);
    message("");
    fail("");
    try {
      message(await task());
    } catch (e) {
      fail(e instanceof Error ? e.message : "同步失败，请保留本机工程。");
    } finally {
      working(false);
    }
  }
  async function transfer(upload: boolean) {
    if (!provider || kind === "settings") return "";
    const target = destination === "github" ? repo : "平台个人空间";
    if (
      upload &&
      !confirm(
        `将当前${label}和工程内所有素材（含主持秘密）上传至${target}？请确认有权上传这些素材。`,
      )
    )
      return "已取消。";
    const snapshot = await provider.read(kind);
    if (!mounted.current) return "";
    if (upload) {
      if (
        snapshot &&
        !confirm(
          `将替换${target}中的${label}备份（版本 ${snapshot.version.slice(0, 9)}）。其他设备上的修改不会合并，确定继续？`,
        )
      )
        return "已取消。";
      const payload = await read();
      if (!mounted.current) return "";
      await provider.write(kind, payload, snapshot?.version);
      return `${label}已上传至${target}。`;
    }
    if (!snapshot) throw Error("这里还没有备份。");
    await restore(snapshot.contents);
    return "已读取备份，请核对导入内容。";
  }
  return (
    <div className="sync-panel">
      <fieldset disabled={busy || disabled}>
        {kind === "settings" ? (
          <>
            <legend>GitHub 云同步</legend>
            <p>
              此连接保存在本机。上传与恢复请在剧本工作室或地图工程里操作。每次打开同步面板都需要解锁。
            </p>
          </>
        ) : (
          <>
            <legend>云同步 · {label}</legend>
            <p>
              每个位置保留一份{label}
              快照。仅在点击上传时传输，包含非公开内容。云端管理员可能读取文件。
            </p>
            <select
              aria-label="存储位置"
              value={destination}
              onChange={(e) => {
                setDestination(e.target.value);
                fail("");
                message("");
              }}
            >
              <option value="platform">平台个人空间</option>
              <option value="github">GitHub 私有仓库</option>
            </select>
          </>
        )}
        {destination === "platform" && !getToken() && (
          <p>请从已登录的模块大厅进入，平台 GM 需先开启云存储。</p>
        )}
        {destination === "github" && (
          <>
            <details>
              <summary>如何配置 GitHub？</summary>
              <ol>
                <li>
                  前往{" "}
                  <a href="https://github.com/new" target="_blank" rel="noreferrer">
                    新建仓库
                  </a>
                  ，选择 Private，建议使用空仓库。如果无法首次写入，可先添加 README。
                </li>
                <li>
                  在 GitHub 设置的 Developer settings → Personal access tokens →{" "}
                  <a
                    href="https://github.com/settings/personal-access-tokens/new"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Fine-grained tokens
                  </a>{" "}
                  创建令牌。设置有效期，Resource owner 选自己，Only select repositories
                  仅勾选刚才的仓库。
                </li>
                <li>
                  Repository permissions 只授予 Contents → Read and write，保留默认
                  Metadata。生成后在本页粘贴令牌，另设本机解锁口令。
                </li>
                <li>
                  令牌由浏览器加密保存在本机，直连 GitHub。每次重新打开需解锁。工程以明文保存在仓库
                  AgencyOS
                  目录，版本历史会保留旧内容。仅在可信设备使用，忘记口令请移除连接并重新配置。令牌可在
                  GitHub 撤销。
                </li>
              </ol>
            </details>
            {git ? (
              <p>已连接 · {repo}</p>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const values = new FormData(form);
                  void run(async () => {
                    const pass = String(values.get("pass"));
                    const token = vault
                      ? await unlock(vault, pass)
                      : String(values.get("token")).trim();
                    const remote = github(repo, token);
                    await remote.check();
                    if (!mounted.current) return "";
                    if (!vault) {
                      const box = await seal(repo, token, pass);
                      if (!mounted.current) return "";
                      localStorage.setItem(vaultKey, JSON.stringify(box));
                      setVault(box);
                    }
                    form.reset();
                    setGit(remote);
                    return "仓库可访问，写入权限会在首次上传时验证。";
                  });
                }}
              >
                <input
                  aria-label="GitHub 仓库"
                  autoComplete="off"
                  required
                  value={repo}
                  readOnly={!!vault}
                  placeholder="用户名/私有仓库名"
                  onChange={(e) => setRepo(e.target.value.trim())}
                />
                {!vault && (
                  <input
                    name="token"
                    type="password"
                    required
                    autoComplete="off"
                    placeholder="Fine-grained token"
                    aria-label="GitHub 令牌"
                  />
                )}
                <input
                  name="pass"
                  type="password"
                  required
                  minLength={10}
                  autoComplete="off"
                  aria-label="本机解锁口令"
                  placeholder={vault ? "本机解锁口令" : "设置本机解锁口令（至少 10 位）"}
                />
                <button>{vault ? "解锁并连接" : "加密保存并连接"}</button>
              </form>
            )}
            {vault && (
              <button
                type="button"
                onClick={() => {
                  localStorage.removeItem(vaultKey);
                  setVault(null);
                  setGit(undefined);
                  setRepo("");
                  message("已移除本机连接，仓库数据不受影响。");
                  fail("");
                }}
              >
                移除本机连接
              </button>
            )}
          </>
        )}
        {kind !== "settings" && (
          <div className="sync-actions">
            <button
              type="button"
              disabled={!provider || (destination === "platform" && !getToken())}
              onClick={() => void run(() => transfer(true))}
            >
              上传当前{label}
            </button>
            <button
              type="button"
              disabled={!provider || (destination === "platform" && !getToken())}
              onClick={() => void run(() => transfer(false))}
            >
              读取云端备份
            </button>
          </div>
        )}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <p role="status">{busy ? "正在连接…" : status}</p>
    </div>
  );
}
