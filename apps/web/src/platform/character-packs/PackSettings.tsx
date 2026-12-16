import { useEffect, useState } from "react";
import { PackagePlus, Trash2 } from "lucide-react";
import { api, del, put } from "../../api";
import {
  officialId,
  packLimit,
  type Catalog,
  type Manifest,
} from "../../../../../packages/character-pack-format/character-pack-format.js";
import { getCatalog } from "./storage";
export function PackSettings() {
  const [catalog, set] = useState<Catalog>(),
    [busy, working] = useState(false),
    [error, fail] = useState("");
  const [upload, prepare] = useState<{ file: File; manifest: Manifest }>(),
    [allowed, confirm] = useState(false);
  async function run(task: () => Promise<void>) {
    working(true);
    fail("");
    try {
      await task();
    } catch (e) {
      fail(e instanceof Error ? e.message : "操作失败。");
    } finally {
      working(false);
    }
  }
  const refresh = async () => set(await getCatalog());
  useEffect(() => {
    void run(refresh);
  }, []);
  async function preview(file: File) {
    prepare(undefined);
    confirm(false);
    if (file.size > packLimit || !file.name.toLowerCase().endsWith(".zip"))
      throw Error("请选择 8 MiB 以内的源 ZIP 文件。");
    const { openPack } = await import("./archive");
    const { manifest, outfit } = await openPack(new Uint8Array(await file.arrayBuffer()));
    if (outfit) throw Error("请使用作者提供的源 ZIP，不支持发布分享卡。");
    if (manifest.id === officialId) throw Error("AgencyOS-64px 随平台内置，不能覆盖。");
    if (catalog?.items.some((p) => p.id === manifest.id))
      throw Error("该 ID 已发布，请先下架旧包。");
    prepare({ file, manifest });
  }
  async function publish() {
    if (!upload || !allowed) return;
    const data = new FormData();
    data.append("file", upload.file);
    await api("/admin/character-packs", { method: "POST", body: data });
    prepare(undefined);
    confirm(false);
    await refresh();
  }
  return (
    <section className="p-card sys-panel">
      <div className="sys-heading">
        <div>
          <h2>角色素材包</h2>
          <p>发布后，所有登录用户都可以在角色生成器中选择，按需下载。个人包不会上传。</p>
        </div>
      </div>
      {error && (
        <p role="alert" className="p-alert error">
          {error}
        </p>
      )}
      {catalog && (
        <>
          <label className="sys-toggle">
            <input
              type="checkbox"
              checked={catalog.sharing}
              disabled={busy}
              onChange={(e) => {
                const sharing = e.target.checked;
                void run(async () => {
                  set({ ...catalog, sharing });
                  try {
                    await put("/admin/character-packs/sharing", { sharing });
                  } catch (error) {
                    set(catalog);
                    throw error;
                  }
                });
              }}
            />
            允许平台内分享素材包
          </label>
          <p>
            仅对声明可再分发的自制包显示分享按钮。分享卡和备用包在本机导出，由玩家自行发送。关闭不影响已发出的文件，也不会禁用个人导入。
          </p>
          <div className="sys-list">
            {catalog.items.map((p) => (
              <div className="sys-policy" key={p.id}>
                <div>
                  <strong>
                    {p.name} {p.id === officialId ? "· 官方" : ""}
                  </strong>
                  <p>
                    {p.format} · {p.author} · {Math.ceil(p.size / 1024)} KiB ·{" "}
                    {p.redistributable ? "允许分享" : "禁止分享"}
                  </p>
                  <small>
                    {p.id} · {p.license || "未注明许可"}
                  </small>
                </div>
                {p.id === officialId ? (
                  <span>平台内置 · 随版本更新</span>
                ) : (
                  <button
                    className="p-btn small danger"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`下架「${p.name}」？已保存的棋子不会改变。`))
                        void run(async () => {
                          await del("/admin/character-packs/" + p.id);
                          await refresh();
                        });
                    }}
                  >
                    <Trash2 size={15} />
                    下架
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="sys-form">
            <div className="sys-upload">
              <label>
                <PackagePlus size={25} />
                <strong>{upload?.file.name ?? "选择自制素材包"}</strong>
                <small>ZIP 最大 8 MiB{upload && " · 点击重新选择"}</small>
                <input
                  type="file"
                  accept=".zip"
                  disabled={busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void run(() => preview(f));
                  }}
                />
              </label>
            </div>
            <p>
              根目录必须有 manifest.json。只接受声明与 PNG 部件，不要上传 RPG Maker 安装目录。
              <a href="/downloads/AgencyOS-Character-Component-Kit.zip" download>
                下载规格与示例
              </a>
            </p>
            {upload && (
              <>
                <strong>
                  {upload.manifest.name} · {upload.manifest.id} · {upload.manifest.format}
                </strong>
                <span>
                  {upload.manifest.author} / {upload.manifest.license || "未注明许可"} ·{" "}
                  {upload.manifest.redistributable ? "允许整包分享" : "不开放整包分享"}
                </span>
                <label className="sys-toggle">
                  <input
                    type="checkbox"
                    checked={allowed}
                    onChange={(e) => confirm(e.target.checked)}
                  />
                  我确认拥有在此平台发布全部图层的授权，且不含 RPG Maker 官方资源。
                </label>
                <button
                  className="p-btn primary"
                  type="button"
                  disabled={!allowed || busy}
                  onClick={() => void run(publish)}
                >
                  <PackagePlus size={16} />
                  发布素材包
                </button>
              </>
            )}
          </div>
        </>
      )}
      {busy && <p role="status">正在处理…</p>}
    </section>
  );
}
