import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { usePreview } from "../tactical-map/Workshop";
import { SpriteFrame } from "../tactical-map/SpritePlayer";
import { listTokens, tokenSheet, type TokenItem } from "./api";

function Pick({ item, choose }: { item: TokenItem; choose: (item: TokenItem) => void }) {
  const composed = usePreview(item.kind === "generated" ? item.recipe : undefined);
  const [sheet, setSheet] = useState<string>();
  useEffect(() => {
    if (item.kind !== "uploaded") return;
    let active = true;
    tokenSheet(item).then(
      (url) => active && setSheet(url),
      () => active && setSheet(""),
    );
    return () => {
      active = false;
    };
  }, [item]);
  const url = item.kind === "generated" ? composed : sheet;
  return (
    <button type="button" className="tm-my-token" title={item.name} onClick={() => choose(item)}>
      <SpriteFrame
        url={url || undefined}
        frame={item.frame}
        scale={item.frame === 32 ? 1.5 : 0.75}
      />
      <span>{item.name}</span>
    </button>
  );
}

/**
 * The account's token catalog in the bind dialog: picking one hands back the sprite to save,
 * a generator recipe or the uploaded sheet as a data URL.
 */
export function MyTokens({
  choose,
  fail,
}: {
  choose: (sprite: string) => void;
  fail: (message: string) => void;
}) {
  const [items, setItems] = useState<TokenItem[]>();
  useEffect(() => {
    let active = true;
    listTokens().then(
      (lib) => active && setItems(lib.items),
      () => active && setItems([]),
    );
    return () => {
      active = false;
    };
  }, []);
  async function pick(item: TokenItem) {
    if (item.kind === "generated" && item.recipe) return choose(item.recipe);
    try {
      choose(await tokenSheet(item));
    } catch (e) {
      fail((e as Error).message);
    }
  }
  return (
    <section className="tm-my-tokens" aria-label="我的棋子">
      <div className="tm-row">
        <h3>我的棋子</h3>
        <a href="/workspace/tokens" target="_blank" rel="noopener noreferrer">
          管理棋子目录
          <ExternalLink />
        </a>
      </div>
      {items === undefined ? (
        <small>正在读取…</small>
      ) : items.length === 0 ? (
        <small>
          棋子目录还是空的。在模块大厅的「沙盘棋子目录」里新建或上传后，就能在这里直接选用。
        </small>
      ) : (
        <div className="tm-my-token-list">
          {items.map((item) => (
            <Pick key={item.id} item={item} choose={pick} />
          ))}
        </div>
      )}
    </section>
  );
}
