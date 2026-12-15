import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { FolderOpen, ShieldAlert, X } from "lucide-react";
import type { Outfit, Pack } from "../character-packs/archive";
import { readLayers } from "../../../../../packages/character-pack-format/character-pack-format.js";
import { rowNames, SpriteWalker } from "./SpritePlayer";
import { clipHairAboveHat, resolveHairFile } from "./hat-hair";
import { recolorLayer } from "./recolor";
import "./rpgm-generator.css";

type Sex = "Female" | "Kid" | "Male";
type FileEntry = { kind: "file"; name: string; getFile: () => Promise<File> };
type DirectoryEntry = {
  kind: "directory";
  name: string;
  entries: () => AsyncIterableIterator<[string, FileEntry | DirectoryEntry]>;
  getDirectoryHandle: (name: string) => Promise<DirectoryEntry>;
};
type PickerWindow = Window & {
  showDirectoryPicker?: (options?: { mode: "read" }) => Promise<DirectoryEntry>;
};
type Library = Map<string, Map<string, FileEntry>>;
function packLibrary(pack: Pack): Library {
  const groups: Library = new Map();
  for (const layer of readLayers(pack.manifest, [...pack.files.keys()])) {
    const contents = pack.files.get(layer.path)!;
    const group = groups.get(layer.group) ?? new Map<string, FileEntry>();
    group.set(layer.file, { kind: "file", name: layer.file, getFile: async () => contents });
    groups.set(layer.group, group);
  }
  return groups;
}
type Part = { type: string; number: number; file: FileEntry };
type PartChoice = { number: number; parts: Part[] };
type PartCategory = {
  type: string;
  types: string[];
  name: string;
  optional: boolean;
  defaultSelected?: boolean;
  defaultNumber?: number;
};
const sexNames: Record<string, string> = { Female: "女性", Male: "男性", Kid: "孩童" };
const categories: PartCategory[] = [
  { type: "Body", types: ["Body"], name: "身体", optional: false },
  { type: "Head", types: ["Head"], name: "头部", optional: true, defaultSelected: true },
  { type: "Leg", types: ["Leg"], name: "下装", optional: true, defaultSelected: true },
  { type: "Feet", types: ["Feet"], name: "鞋履", optional: true, defaultSelected: true },
  { type: "Hat", types: ["Hat"], name: "头饰", optional: true },
  {
    type: "RearHair1",
    types: ["RearHair2", "RearHair1"],
    name: "后发",
    optional: true,
    defaultSelected: true,
    defaultNumber: 2,
  },
  {
    type: "Clothing1",
    types: ["Clothing2", "Clothing1"],
    name: "服装",
    optional: true,
    defaultSelected: true,
  },
  {
    type: "FrontHair1",
    types: ["FrontHair2", "FrontHair1"],
    name: "前发",
    optional: true,
    defaultSelected: true,
    defaultNumber: 2,
  },
  { type: "Beard1", types: ["Beard2", "Beard1"], name: "胡须", optional: true },
  { type: "Glasses", types: ["Glasses"], name: "眼镜", optional: true },
  { type: "Ears", types: ["Ears"], name: "耳朵", optional: true },
  { type: "BeastEars", types: ["BeastEars"], name: "兽耳", optional: true },
  { type: "AccA", types: ["AccA", "AccB"], name: "配饰", optional: true },
  { type: "Cloak1", types: ["Cloak2", "Cloak1"], name: "披风", optional: true },
  { type: "Tail1", types: ["Tail2", "Tail1"], name: "尾巴", optional: true },
  { type: "Wing1", types: ["Wing2", "Wing1"], name: "翅膀", optional: true },
  { type: "FacialMark", types: ["FacialMark"], name: "面部标记", optional: true },
] as const;
const pattern = /^TV_([A-Za-z0-9]+)_p(\d+)(_hat)?(_c)?\.png$/i;

function PartOption({
  choice,
  size,
  selected,
  onSelect,
}: {
  choice: PartChoice;
  size: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "empty" | "error">("loading");
  useEffect(() => {
    let objectUrl = "";
    let active = true;
    void Promise.all(choice.parts.map((part) => part.file.getFile().then(createImageBitmap)))
      .then(async (images) => {
        if (
          images.some(
            (image) => image.width !== size * 3 || image.height !== size * (size === 64 ? 5 : 4),
          )
        ) {
          images.forEach((image) => image.close());
          throw Error("部件尺寸错误");
        }
        const sources = images.map((image) => {
          const canvas = document.createElement("canvas");
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext("2d", { willReadFrequently: true });
          if (!context) throw Error("无法读取部件图像");
          context.drawImage(image, 0, 0);
          return { image, data: context.getImageData(0, 0, image.width, image.height).data };
        });
        let bestRow = -1;
        let bestColumn = -1;
        let bestCount = 0;
        let frontCenterCount = 0;
        for (let row = 0; row < 4; row++) {
          for (let column = 0; column < 3; column++) {
            let count = 0;
            for (const source of sources) {
              for (let y = row * size; y < (row + 1) * size; y++) {
                for (let x = column * size; x < (column + 1) * size; x++) {
                  if (source.data[(y * size * 3 + x) * 4 + 3] > 0) count++;
                }
              }
            }
            if (row === 0 && column === 1) frontCenterCount = count;
            if (count > bestCount) {
              bestCount = count;
              bestRow = row;
              bestColumn = column;
            }
          }
        }
        if (frontCenterCount > 0) {
          bestRow = 0;
          bestColumn = 1;
        }
        if (bestRow < 0) {
          sources.forEach(({ image }) => image.close());
          if (active) setStatus("empty");
          return;
        }
        const thumbnail = document.createElement("canvas");
        thumbnail.width = 48;
        thumbnail.height = 48;
        const context = thumbnail.getContext("2d");
        if (!context) {
          sources.forEach(({ image }) => image.close());
          throw Error("无法生成部件缩略图");
        }
        context.imageSmoothingEnabled = false;
        for (const { image } of sources) {
          context.drawImage(image, bestColumn * size, bestRow * size, size, size, 8, 8, 32, 32);
          image.close();
        }
        const blob = await new Promise<Blob | null>((resolve) =>
          thumbnail.toBlob(resolve, "image/png"),
        );
        if (!blob) throw Error("无法生成部件缩略图");
        objectUrl = URL.createObjectURL(blob);
        if (active) {
          setUrl(objectUrl);
          setStatus("ready");
        } else URL.revokeObjectURL(objectUrl);
      })
      .catch(() => {
        if (active) setStatus("error");
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [choice, size]);
  const label = `部件 ${String(choice.number).padStart(2, "0")}`;
  const unavailable = status === "empty" || status === "error";
  return (
    <button
      type="button"
      className="ws-rpgm-option"
      aria-pressed={selected}
      aria-label={
        unavailable ? `${label}（${status === "empty" ? "空白素材" : "无法读取"}）` : label
      }
      disabled={status !== "ready"}
      onClick={onSelect}
    >
      <span
        className="ws-rpgm-option-art"
        style={
          url
            ? ({ "--ws-rpgm-part-image": `url(${JSON.stringify(url)})` } as CSSProperties)
            : undefined
        }
        aria-hidden="true"
      >
        {status === "loading"
          ? "读取中"
          : status === "empty"
            ? "空白"
            : status === "error"
              ? "不可读"
              : null}
      </span>
      <span>{status === "empty" ? "空白素材" : label}</span>
    </button>
  );
}

async function* entries(dir: DirectoryEntry) {
  for await (const pair of dir.entries()) yield pair;
}
async function indexFolder(root: DirectoryEntry): Promise<Library> {
  const tv = root.name.toLowerCase() === "tv" ? root : await root.getDirectoryHandle("TV");
  const out: Library = new Map();
  let count = 0;
  for (const sex of Object.keys(sexNames) as Sex[]) {
    let folder: DirectoryEntry;
    try {
      folder = await tv.getDirectoryHandle(sex);
    } catch {
      continue;
    }
    const files = new Map<string, FileEntry>();
    for await (const [name, file] of entries(folder)) {
      if (++count > 1200) throw Error("TV 文件过多，请选择 RPG Maker MV 的 Generator 文件夹。");
      if (file.kind === "file" && pattern.test(name)) files.set(name, file);
    }
    if (files.size) out.set(sex, files);
  }
  if (!out.size)
    throw Error("所选目录中找不到 TV/Female、TV/Male、TV/Kid，请选择 Generator 文件夹。");
  return out;
}
function indexFallback(list: FileList): Library {
  const out: Library = new Map();
  let count = 0;
  for (const file of Array.from(list)) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? "";
    const paths = rel.split("/");
    const tv = paths.findIndex((p) => p.toLowerCase() === "tv");
    const sex = paths[tv + 1] as Sex;
    if (tv < 0 || !(sex in sexNames) || !pattern.test(file.name)) continue;
    let group = out.get(sex);
    if (!group) out.set(sex, (group = new Map()));
    group.set(file.name, { kind: "file", name: file.name, getFile: async () => file });
    if (++count > 1200) throw Error("选择的 TV PNG 超过 1200 个文件。");
  }
  if (!out.size)
    throw Error("没有找到 TV/{Female,Male,Kid} 下的 PNG 文件，请选择 Generator 文件夹。");
  return out;
}
function variants(files: Map<string, FileEntry> | undefined, type: string): Part[] {
  if (!files) return [];
  const prefix = `TV_${type}_p`;
  const result: Part[] = [];
  for (const [name, file] of files) {
    if (
      !name.startsWith(prefix) ||
      !name.toLowerCase().endsWith(".png") ||
      name.toLowerCase().endsWith("_c.png") ||
      name.toLowerCase().endsWith("_hat.png")
    )
      continue;
    const number = name.slice(prefix.length, -4);
    if (/^\d+$/.test(number)) result.push({ type, number: Number(number), file });
  }
  return result.sort((a, b) => a.number - b.number);
}
function bytesOf(url: string) {
  const value = url.slice(url.indexOf(",") + 1);
  return (
    Math.floor((value.length * 3) / 4) - (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0)
  );
}

export function RpgMakerGenerator({
  pack,
  actions,
  share,
  back,
}: {
  pack?: Pack;
  share?: (sprite: string, outfit: Outfit, ready: boolean) => ReactNode;
  actions: (sprite: string, ready: boolean, kind: "uploaded") => ReactNode;
  back: () => void;
}) {
  const native = pack?.manifest.format === "AgencyOS";
  const size = native ? 64 : 48,
    width = size * 3,
    height = native ? 320 : 192;
  const initial = pack?.outfit;
  const [consent, checkConsent] = useState(false),
    [confirmed, confirm] = useState(!!pack),
    [library, setLibrary] = useState<Library | undefined>(() =>
      pack ? packLibrary(pack) : undefined,
    ),
    [sex, setSex] = useState<string>(initial?.group ?? library?.keys().next().value ?? "Female"),
    [picked, setPicked] = useState<Record<string, number>>(initial?.picked ?? {}),
    [activeType, setActiveType] = useState("Body"),
    [playing, setPlaying] = useState(false),
    [previewRow, setPreviewRow] = useState(0);
  const [skin, setSkin] = useState(initial?.colors[0] ?? "#f2c7a4"),
    [hair, setHair] = useState(initial?.colors[1] ?? "#78513c"),
    [cloth, setCloth] = useState(initial?.colors[2] ?? "#39779b"),
    [accent, setAccent] = useState(initial?.colors[3] ?? "#dfa449"),
    [cloakColor, setCloakColor] = useState(initial?.colors[4] ?? initial?.colors[2] ?? "#8f2d3e"),
    [accColor, setAccColor] = useState(initial?.colors[5] ?? initial?.colors[2] ?? "#9b5d34"),
    [tinted, setTinted] = useState<[boolean, boolean, boolean, boolean, boolean, boolean]>(() => {
      if (initial?.tinted?.length === 6) {
        return [
          initial.tinted[0],
          initial.tinted[1],
          initial.tinted[2],
          initial.tinted[3],
          initial.tinted[4],
          initial.tinted[5],
        ];
      }
      if (initial?.tinted?.length === 4) {
        return [
          initial.tinted[0],
          initial.tinted[1],
          initial.tinted[2],
          initial.tinted[3],
          initial.tinted[2],
          initial.tinted[2],
        ];
      }
      return initial || !native
        ? [true, true, true, true, true, true]
        : [false, false, false, false, false, false];
    }),
    [sheet, setSheet] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    fallback = useRef<HTMLInputElement>(null),
    previewJob = useRef(0);
  useEffect(() => {
    const node = dialog.current;
    if (!pack && node && !node.open) node.showModal();
    fallback.current?.setAttribute("webkitdirectory", "");
    fallback.current?.setAttribute("directory", "");
  }, [pack]);
  const files = library?.get(sex);
  const parts = useMemo(
    () =>
      categories
        .map((category) => {
          const byType = category.types.map((type) => variants(files, type));
          const numbers = [
            ...new Set(byType.flatMap((items) => items.map((item) => item.number))),
          ].sort((a, b) => a - b);
          const items: PartChoice[] = numbers.map((number) => ({
            number,
            parts: byType.flatMap((typeItems) =>
              typeItems.filter((item) => item.number === number),
            ),
          }));
          return {
            ...category,
            name: native
              ? (({ FrontHair1: "发型", Clothing1: "上装" } as Record<string, string>)[
                  category.type
                ] ?? category.name)
              : category.name,
            items,
          };
        })
        .filter((category) => category.items.length),
    [files, native],
  );
  const chosen = useMemo(
    () =>
      parts.flatMap((part) => {
        const defaultNumber =
          part.defaultSelected || !part.optional
            ? (part.items.find((item) => item.number === part.defaultNumber)?.number ??
              part.items[0]?.number ??
              0)
            : 0;
        const choice =
          part.items.find((item) => item.number === (picked[part.type] ?? defaultNumber)) ?? null;
        return choice?.parts ?? [];
      }),
    [parts, picked],
  );
  function close() {
    dialog.current?.close();
    back();
  }
  async function openDirectory() {
    setBusy(true);
    setError("");
    try {
      const picker = (window as PickerWindow).showDirectoryPicker;
      if (picker) {
        const root = await picker.call(window, { mode: "read" });
        const next = await indexFolder(root);
        setLibrary(next);
        setSex(next.keys().next().value!);
        setPicked({});
        setSheet("");
      } else fallback.current?.click();
    } catch (e) {
      if ((e as DOMException).name !== "AbortError") setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function openFiles(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true);
    setError("");
    try {
      const next = indexFallback(list);
      setLibrary(next);
      setSex(next.keys().next().value!);
      setPicked({});
      setSheet("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const load = useCallback(
    async (file?: FileEntry) => {
      if (!file) return undefined;
      const input = await file.getFile();
      if (input.size > 1_000_000) throw Error("单个 TV 图层不得超过 1 MB。");
      if (input.type && input.type !== "image/png") throw Error("RPG Maker TV 图层应为 PNG。");
      const image = await createImageBitmap(input);
      if (image.width !== width || image.height !== height) {
        image.close();
        throw Error(`${file.name} 尺寸不是 ${width}×${height}。`);
      }
      return image;
    },
    [width, height],
  );
  const recipe = useMemo(
    () => ({ chosen, skin, hair, cloth, accent, cloakColor, accColor, tinted }),
    [chosen, skin, hair, cloth, accent, cloakColor, accColor, tinted],
  );
  const [rendered, setRendered] = useState<typeof recipe>();
  const makeSheet = useCallback(async () => {
    if (!files || !confirmed) return;
    const job = ++previewJob.current;
    setBusy(true);
    setError("");
    const output = document.createElement("canvas");
    output.width = 192;
    output.height = 320;
    const out = output.getContext("2d", { willReadFrequently: true })!;
    out.imageSmoothingEnabled = false;
    try {
      const order = [
        "Tail2",
        "Tail1",
        "Wing2",
        "Wing1",
        "Body",
        "Head",
        "Leg",
        "Feet",
        "RearHair2",
        "RearHair1",
        "Clothing2",
        "Cloak2",
        "Cloak1",
        "Clothing1",
        "Ears",
        "BeastEars",
        "FrontHair2",
        "FrontHair1",
        "Beard2",
        "Beard1",
        "Glasses",
        "AccA",
        "AccB",
        "FacialMark",
        "Hat",
      ];
      const layers = new Map<string, HTMLCanvasElement>();
      const wearingHat = chosen.some((part) => part.type === "Hat");
      const autoClipHair = new Set<string>();
      for (const type of order) {
        const choice = chosen.find((part) => part.type === type);
        if (previewJob.current !== job) return;
        if (!choice) continue;
        const { file: activeFile, usesHatVariant } = resolveHairFile(
          files,
          type,
          choice.file,
          wearingHat,
        );
        const baseImage = await load(activeFile);
        if (!baseImage) continue;
        if (wearingHat && type.includes("Hair") && !usesHatVariant) autoClipHair.add(type);
        const layer = document.createElement("canvas");
        layer.width = width;
        layer.height = height;
        const ctx = layer.getContext("2d", { willReadFrequently: true })!;
        ctx.drawImage(baseImage, 0, 0);
        baseImage.close();
        const pixels = ctx.getImageData(0, 0, width, height);
        const maskFile = files.get(activeFile.name.replace(/\.png$/i, "_c.png"));
        const mask = await load(maskFile);
        if (mask) {
          const m = document.createElement("canvas");
          m.width = width;
          m.height = height;
          const mc = m.getContext("2d", { willReadFrequently: true })!;
          mc.drawImage(mask, 0, 0);
          mask.close();
          const map = mc.getImageData(0, 0, width, height).data;
          const target =
            type === "Body" || type === "Head"
              ? [tinted[0] ? skin : undefined]
              : type.includes("Hair") || type.startsWith("Beard")
                ? [tinted[1] ? hair : undefined]
                : type.startsWith("Cloak")
                  ? [tinted[4] ? cloakColor : undefined, tinted[3] ? accent : undefined]
                  : type.startsWith("Acc")
                    ? [tinted[5] ? accColor : undefined, tinted[3] ? accent : undefined]
                    : ["Hat", "Leg", "Feet"].includes(type) || type.startsWith("Clothing")
                      ? [tinted[2] ? cloth : undefined, tinted[3] ? accent : undefined]
                      : [];
          if (target.some(Boolean)) {
            recolorLayer(pixels.data, map, target, native);
            ctx.putImageData(pixels, 0, 0);
          }
        }
        layers.set(type, layer);
      }
      const hatLayer = layers.get("Hat");
      if (hatLayer && autoClipHair.size) {
        const hatPixels = hatLayer
          .getContext("2d", { willReadFrequently: true })!
          .getImageData(0, 0, width, height).data;
        for (const hairType of autoClipHair) {
          const hairLayer = layers.get(hairType);
          if (!hairLayer) continue;
          const hairCtx = hairLayer.getContext("2d", { willReadFrequently: true })!;
          const hairImage = hairCtx.getImageData(0, 0, width, height);
          clipHairAboveHat(hairImage.data, hatPixels, width, size, native ? 5 : 4);
          hairCtx.putImageData(hairImage, 0, 0);
        }
      }
      const raisedLayers = ["Wing2", "Wing1", "Tail2", "Tail1", "Cloak2", "Cloak1"];
      const raisedSet = new Set(raisedLayers);
      for (let row = 0; row < (native ? 5 : 4); row++) {
        const directionOrder =
          row === 0
            ? order
            : [
                ...order.filter((type) => !raisedSet.has(type)),
                ...raisedLayers.filter((type) => order.includes(type)),
              ];
        for (const type of directionOrder) {
          const layer = layers.get(type);
          if (!layer) continue;
          for (let col = 0; col < 3; col++) {
            out.drawImage(
              layer,
              col * size,
              row * size,
              size,
              size,
              col * 64 + (native ? 0 : 8),
              row * 64 + (native ? 0 : 14),
              size,
              size,
            );
          }
        }
      }
      // Keep a hand-drawn down pose. Only synthesize a missing fifth row.
      if (!native || !out.getImageData(64, 256, 64, 64).data.some((n, i) => i % 4 === 3 && n)) {
        const pose = document.createElement("canvas");
        pose.width = size;
        pose.height = size;
        pose
          .getContext("2d")!
          .drawImage(output, native ? 64 : 72, native ? 0 : 14, size, size, 0, 0, size, size);
        out.save();
        out.translate(native ? 128 : 120, native ? 256 : 270);
        out.rotate(Math.PI / 2);
        out.drawImage(pose, 0, 0);
        out.restore();
      }
      const result = output.toDataURL("image/png");
      if (bytesOf(result) > 285 * 1024) throw Error("合成 PNG 超过棋子目录单图大小限制。");
      if (previewJob.current === job) {
        setSheet(result);
        setRendered(recipe);
        setPlaying(false);
      }
    } catch (e) {
      if (previewJob.current === job) {
        setSheet("");
        setError((e as Error).message);
      }
    } finally {
      if (previewJob.current === job) setBusy(false);
    }
  }, [
    files,
    confirmed,
    chosen,
    skin,
    hair,
    cloth,
    accent,
    cloakColor,
    accColor,
    tinted,
    native,
    width,
    height,
    size,
    load,
    recipe,
  ]);
  useEffect(() => {
    if (!files || !confirmed) return;
    const timer = window.setTimeout(() => void makeSheet(), 140);
    return () => {
      window.clearTimeout(timer);
      previewJob.current += 1;
    };
  }, [files, confirmed, makeSheet]);

  const ready = !!sheet && !busy && rendered === recipe;
  const activePart = parts.find((part) => part.type === activeType) ?? parts[0];
  const selectedNumber = activePart
    ? (picked[activePart.type] ??
      (activePart.defaultSelected || !activePart.optional
        ? (activePart.items.find((item) => item.number === activePart.defaultNumber)?.number ??
          activePart.items[0]?.number ??
          0)
        : 0))
    : 0;
  return (
    <section className="ws-rpgm">
      {!pack && (
        <input
          ref={fallback}
          className="ws-rpgm-fallback"
          type="file"
          accept="image/png"
          multiple
          onChange={(e) => void openFiles(e.target.files)}
        />
      )}
      {confirmed ? (
        <>
          {!pack && (
            <>
              <div className="ws-rpgm-head">
                <div>
                  <h3>RPG Maker MV · 本机素材</h3>
                  <p>只读取 TV 行走角色层；关闭画风即释放本机素材。</p>
                </div>
                <button type="button" className="p-btn" onClick={() => void openDirectory()}>
                  <FolderOpen />
                  {busy ? "正在读取…" : "重新选择 Generator"}
                </button>
              </div>
            </>
          )}
          {library && files && (
            <>
              <div className="ws-rpgm-editor">
                <div className="ws-rpgm-picker">
                  <label className="ws-rpgm-sex">
                    体型
                    <select
                      value={sex}
                      onChange={(e) => {
                        setSex(e.target.value);
                        setPicked({});
                        setPlaying(false);
                      }}
                    >
                      {[...library.keys()].map((s) => (
                        <option key={s} value={s}>
                          {Object.hasOwn(sexNames, s) ? sexNames[s] : s}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="ws-rpgm-categories" role="tablist" aria-label="角色部件类别">
                    {parts.map((part) => (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activePart?.type === part.type}
                        key={part.type}
                        onClick={() => setActiveType(part.type)}
                      >
                        {part.name}
                        <small>{part.items.length}</small>
                      </button>
                    ))}
                  </div>
                  {activePart && (
                    <section
                      className="ws-rpgm-options"
                      role="tabpanel"
                      aria-label={activePart.name}
                    >
                      <p>
                        选择{activePart.name}，{!native && "A/B 同编号部件会自动组合，"}
                        预览随之更新。
                      </p>
                      <div className="ws-rpgm-option-grid">
                        {activePart.optional && (
                          <button
                            type="button"
                            className="ws-rpgm-option ws-rpgm-none"
                            aria-pressed={selectedNumber === 0}
                            onClick={() => {
                              setPicked({ ...picked, [activePart.type]: 0 });
                              setPlaying(false);
                            }}
                          >
                            <span aria-hidden="true">无</span>
                            <span>不使用</span>
                          </button>
                        )}
                        {activePart.items.map((item) => (
                          <PartOption
                            key={`${sex}-${activePart.type}-${item.number}`}
                            size={size}
                            choice={item}
                            selected={selectedNumber === item.number}
                            onSelect={() => {
                              setPicked({ ...picked, [activePart.type]: item.number });
                              setPlaying(false);
                            }}
                          />
                        ))}
                      </div>
                    </section>
                  )}
                  {(!pack || [...files.keys()].some((name) => name.endsWith("_c.png"))) && (
                    <details className="ws-rpgm-colors">
                      <summary>调整配色</summary>
                      <div className="ws-rpgm-color-grid">
                        {(
                          [
                            ["肤色", skin, setSkin, 0, true],
                            ["头发", hair, setHair, 1, true],
                            ["衣服", cloth, setCloth, 2, true],
                            ["衣服辅色", accent, setAccent, 3, true],
                            [
                              "披风",
                              cloakColor,
                              setCloakColor,
                              4,
                              !pack ||
                                [...files.keys()].some((n) => /^TV_Cloak\d+_p\d+_c\.png$/i.test(n)),
                            ],
                            [
                              "配饰",
                              accColor,
                              setAccColor,
                              5,
                              !pack ||
                                [...files.keys()].some((n) => /^TV_Acc[AB]_p\d+_c\.png$/i.test(n)),
                            ],
                          ] as const
                        )
                          .filter(([, , , , visible]) => visible)
                          .map(([name, value, set, idx]) => (
                            <label key={name}>
                              <span className="ws-rpgm-color-label">
                                {name}
                                {native && !tinted[idx] && <small>（原色）</small>}
                                {native && tinted[idx] && (
                                  <button
                                    type="button"
                                    className="ws-rpgm-color-clear"
                                    title={`恢复${name}原色`}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      const next: [
                                        boolean,
                                        boolean,
                                        boolean,
                                        boolean,
                                        boolean,
                                        boolean,
                                      ] = [...tinted];
                                      next[idx] = false;
                                      setTinted(next);
                                      setPlaying(false);
                                    }}
                                  >
                                    原色
                                  </button>
                                )}
                              </span>
                              <input
                                type="color"
                                value={value}
                                onChange={(e) => {
                                  set(e.target.value);
                                  if (!tinted[idx]) {
                                    const next: [
                                      boolean,
                                      boolean,
                                      boolean,
                                      boolean,
                                      boolean,
                                      boolean,
                                    ] = [...tinted];
                                    next[idx] = true;
                                    setTinted(next);
                                  }
                                  setPlaying(false);
                                }}
                              />
                            </label>
                          ))}
                        {native && tinted.some(Boolean) && (
                          <button
                            type="button"
                            className="p-btn ws-rpgm-reset-colors"
                            onClick={() => {
                              setTinted([false, false, false, false, false, false]);
                              setPlaying(false);
                            }}
                          >
                            全部恢复原色
                          </button>
                        )}
                      </div>
                    </details>
                  )}
                </div>
                <aside className="ws-rpgm-preview" aria-label="角色实时预览">
                  <h4>实时预览</h4>
                  <div className="ws-rpgm-stage">
                    {sheet ? (
                      <SpriteWalker
                        url={sheet}
                        frame={64}
                        scale={4}
                        row={previewRow}
                        playing={playing}
                        label={native ? "AgencyOS 风格棋子" : "RPG Maker 风格棋子"}
                      />
                    ) : (
                      <span>{busy ? "正在本机合成…" : "选择部件后将在这里预览"}</span>
                    )}
                  </div>
                  <div className="ws-rpgm-directions" role="group" aria-label="预览朝向">
                    {rowNames.slice(0, native ? 5 : 4).map((name, row) => (
                      <button
                        type="button"
                        key={name}
                        aria-pressed={previewRow === row}
                        onClick={() => {
                          setPreviewRow(row);
                          setPlaying(false);
                        }}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                  <div className="ws-rpgm-preview-actions">
                    <button
                      type="button"
                      className="p-btn"
                      disabled={!ready || previewRow === 4}
                      aria-pressed={playing}
                      onClick={() => setPlaying(!playing)}
                    >
                      {playing ? "暂停序列帧" : "播放序列帧"}
                    </button>
                    {sheet && actions(sheet, ready, "uploaded")}
                    {sheet &&
                      share?.(
                        sheet,
                        {
                          group: sex,
                          picked,
                          colors: [skin, hair, cloth, accent, cloakColor, accColor],
                          ...(native ? { tinted } : {}),
                        },
                        ready,
                      )}
                  </div>
                  <small>
                    默认显示正面静帧；可切换朝向检查只在特定方向出现的部件，播放时预览当前朝向的行走序列。
                  </small>
                </aside>
              </div>
            </>
          )}
          {error && (
            <p className="p-alert error" role="alert">
              {error}
            </p>
          )}
        </>
      ) : null}
      {!pack && (
        <dialog
          ref={dialog}
          className="ws-rpgm-consent"
          aria-label="RPG Maker MV 素材授权确认"
          onClose={(event) => event.stopPropagation()}
          onCancel={(e) => {
            e.preventDefault();
            close();
          }}
          onClick={(e) => {
            if (e.target === dialog.current) close();
          }}
        >
          <div className="ws-rpgm-consent-head">
            <ShieldAlert />
            <h3>本机 RPG Maker MV 素材</h3>
            <button type="button" aria-label="关闭" onClick={close}>
              <X />
            </button>
          </div>
          <p>
            选择 Generator 文件夹后，平台只在浏览器内读取你选择的 TV 角色部件并合成预览。
            <strong>原始素材不上传、不保存、不打包、不分享。</strong>
            只有你确认授权并点击保存，合成后的角色 PNG 成品才会上传到你的棋子目录。
          </p>
          <label>
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => checkConsent(e.target.checked)}
            />
            我确认已取得将合成角色成品用于本平台并展示给跑团参与者的授权。
          </label>
          <div className="ws-rpgm-actions">
            <button type="button" className="p-btn" onClick={close}>
              返回其他画风
            </button>
            <button
              type="button"
              className="p-btn primary"
              disabled={!consent || busy}
              onClick={() => {
                confirm(true);
                void openDirectory();
                dialog.current?.close();
              }}
            >
              {busy ? "正在选择…" : "确认授权并选择 Generator 文件夹"}
            </button>
          </div>
        </dialog>
      )}
    </section>
  );
}
