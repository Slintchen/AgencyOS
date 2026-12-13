import { useEffect, useState, useRef, type ReactNode } from "react";
import { X, Download, FileJson, Share2 } from "lucide-react";
import { anchor, blank, frames, hasInk, label, slots } from "./pixels";
import { canvas, download, filename, serialize, sheet, type DocumentState } from "./files";
import credits from "../art/parts/CREDITS.txt?raw";

export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current!.showModal();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onClose={close}>
      <div className="line">
        <h2>{title}</h2>
        <i className="space" />
        <button title="关闭" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
function attribution() {
  download("LPC-CREDITS.txt", credits);
}
export function Templates({
  doc,
  reference,
}: {
  doc: DocumentState;
  reference: HTMLCanvasElement;
}) {
  const { size } = doc;
  const pivot = anchor(size);
  const filenameBase = `${size}px-${doc.slot}`;
  function guides() {
    const ctx = canvas(size * 3, size * 5);
    ctx.fillStyle = "#4e9aff";
    for (const id of frames) {
      const x = (id % 3) * size,
        y = Math.floor(id / 3) * size;
      ctx.strokeStyle = "#f09960";
      ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
      ctx.fillRect(x + pivot.x, y, 1, size);
      ctx.fillRect(x, y + pivot.y, size, 1);
    }
    download(`guides-${filenameBase}.png`, ctx.canvas);
  }
  return (
    <>
      <div className="templates">
        <canvas
          ref={(el) => {
            if (el) {
              el.width = size * 3;
              el.height = size * 5;
              el.getContext("2d")!.drawImage(reference, 0, 0);
            }
          }}
        />
        <div>
          <h3>
            {size * 3} × {size * 5} px · {slots[doc.slot]}
          </h3>
          <p>
            每格 {size} × {size} px，脚底对准 ({pivot.x}, {pivot.y}
            )。从上到下依次是正面、向左、向右、背面、倒地。
          </p>
          <p>左右两列是迈步，站姿放中间。最后一行只用中间一格。</p>
          <button onClick={() => download(`base-${filenameBase}.png`, reference)}>
            <Download />
            参考人偶 PNG
          </button>
          <button onClick={guides}>
            <Download />
            对齐辅助线 PNG
          </button>
          <button
            onClick={() =>
              download(
                `blank-${filenameBase}.png`,
                sheet({ ...doc, tiles: doc.tiles.map(() => blank(size)) }),
              )
            }
          >
            <Download />
            空白透明 PNG
          </button>
        </div>
      </div>
      <p>
        在绘图软件里，把人偶与辅助线作为独立图层。另建透明图层绘制，导出时只保留自己的素材，无需裁边。用「导入」就能回来试穿。
      </p>
      {size === 64 && <button onClick={attribution}>下载 LPC 参考素材署名</button>}
    </>
  );
}
export function Delivery({
  doc,
  id,
  edit,
}: {
  doc: DocumentState;
  id: number;
  edit: (change: Partial<DocumentState>) => void;
}) {
  const { size, tiles } = doc;
  const base = filename(doc);
  const [hint, setHint] = useState("");
  const [show, setShow] = useState(false);
  async function share(project: boolean) {
    try {
      const content = project
        ? serialize(doc)
        : Uint8Array.from(atob(sheet(doc).toDataURL().split(",")[1]), (c) => c.charCodeAt(0));
      const file = new File(
        [content],
        base.replace(/[\\/:*?"<>|]/g, "-") + (project ? ".artist.json" : ".png"),
        { type: project ? "application/json" : "image/png" },
      );
      const files = [file];
      if (!navigator.canShare?.({ files })) {
        setHint(
          project
            ? "此设备不能分享工程，请点「保存工程 JSON」。"
            : "此设备不能直接分享，请下载或长按下方原图保存。",
        );
        if (!project) setShow(true);
        return;
      }
      setHint("");
      await navigator.share({ files });
    } catch (error) {
      if ((error as Error).name !== "AbortError") setHint("分享未完成，请使用下载按钮。");
    }
  }
  const empty = frames.filter((i) => !hasInk(tiles[i]));
  function single() {
    const ctx = canvas(size);
    const pixels = ctx.createImageData(size, size);
    pixels.data.set(tiles[id]);
    ctx.putImageData(pixels, 0, 0);
    download(`${base}-${id}.png`, ctx.canvas);
  }
  return (
    <>
      <p>PNG 只包含原色素材层，保留透明区域。预览换色、人偶、网格和辅助线不会导出。</p>
      <div className="form">
        <label>
          素材名
          <input
            value={doc.name}
            maxLength={60}
            placeholder={slots[doc.slot]}
            onChange={(e) => edit({ name: e.target.value })}
          />
        </label>
        <label>
          画师署名
          <input
            value={doc.author}
            maxLength={80}
            placeholder="选填"
            onChange={(e) => edit({ author: e.target.value })}
          />
        </label>
        <label>
          许可说明
          <input
            value={doc.license}
            maxLength={100}
            placeholder="未指定，由作者确认"
            onChange={(e) => edit({ license: e.target.value })}
          />
        </label>
      </div>
      <details>
        <summary>
          已绘 {13 - empty.length} / 13 帧 ·{" "}
          {empty.length ? `另有 ${empty.length} 帧透明` : "所有帧都有像素"}
        </summary>
        <p>{empty.map(label).join("、")}</p>
      </details>
      <div className="line wrap">
        <button className="primary" onClick={() => download(`${base}.png`, sheet(doc))}>
          <Download />
          完整 PNG · {size * 3}×{size * 5}
        </button>
        <button onClick={() => download(`${base}-walk.png`, sheet(doc, 4))}>四向行走 PNG</button>
        <button onClick={single}>当前帧 PNG</button>
      </div>
      <div className="share-sheet">
        <div className="line wrap">
          {typeof navigator.share === "function" && (
            <button onClick={() => share(false)}>
              <Share2 />
              分享 PNG
            </button>
          )}
          <button aria-expanded={show} onClick={() => setShow(!show)}>
            {show ? "收起原图" : "显示原图 · 长按保存"}
          </button>
        </div>
        {hint && <p role="status">{hint}</p>}
        {show && <img src={sheet(doc).toDataURL()} alt="可长按保存的透明素材图集" />}
      </div>
      <h3>保存工程，换设备继续绘制</h3>
      <p>
        工程保存整套素材、署名和许可，也会包含你导入的自定义参考图。通过「导入」重新打开。每种画风的每个部件只保留一份本机草稿，请另存重要作品。
      </p>
      <div className="line wrap">
        <button onClick={() => download(`${base}.artist.json`, serialize(doc))}>
          <FileJson />
          保存工程 JSON
        </button>
        {typeof navigator.share === "function" && (
          <button onClick={() => share(true)}>
            <Share2 />
            分享工程
          </button>
        )}
      </div>
    </>
  );
}
export function Help() {
  return (
    <>
      <h3>在平板上画</h3>
      <p>
        单指或触控笔绘制，双指缩放、移动，点倍率回到全图。开启「仅用笔」后，手指只能移动画布。若触控笔无法画线，请关闭此开关。
      </p>
      <p>
        在「部件」「调色」「动作」间切换。点画布上方箭头换帧，用「微调」移动一像素。导出时可以保存透明
        PNG，或显示原图后长按保存。发送时请选原文件，避免图片被压缩。
      </p>
      <h3>从一张正面站姿开始</h3>
      <p>
        选择画风和部件，在中间绘制。点动作缩略图切换帧。复制站姿，再到同方向迈步帧粘贴和微调。「洋葱皮」会淡显相邻帧的笔迹。
      </p>
      <p>
        想重新设计整套人物，先选「整个人物」画完并导出完整
        PNG，再到其他部件里用「自定义底图」载入。试穿只用于对齐，自定义底图始终在素材下方。
      </p>
      <h3>绘图与交付</h3>
      <p>
        B 画笔，E 橡皮，G 填充，I 吸管。右键擦除，Alt 点击吸色，Ctrl + Z 撤销，Ctrl + Shift + Z
        重做。方向键每次移动当前帧的素材一像素，碰到边缘就停下。填充只识别素材层的边界。
      </p>
      <p>
        导入单帧 PNG 会替换选中帧，四行图集保留已有倒地帧，五行图集替换全部。LPC
        换色只作用于匹配色阶的像素。导出的素材需另行接入生成器。
      </p>
      <p>所有操作都在本机完成。更换浏览器或移动离线文件前请先保存工程。</p>
      <details>
        <summary>LPC 参考素材来源与署名</summary>
        <pre>{credits}</pre>
        <button onClick={attribution}>下载署名</button>
      </details>
    </>
  );
}
