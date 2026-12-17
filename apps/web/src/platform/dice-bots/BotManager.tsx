import { useState, useRef, type FormEvent } from "react";
import { Download, Upload, RefreshCw, Pencil, Unplug, Bot, ChevronRight } from "lucide-react";
import { useAuth } from "../../Auth";
import { isCurrentSession, sessionGeneration } from "../../api";
import {
  importDiceBot,
  downloadDiceConnector,
  revokeDiceBot,
  updateDiceBot,
  type DiceBot,
  type DiceConnectionPackage,
} from "../troupe/api";
import { useDiceBots, modeName, connectionStatus } from "./useDiceBots";
import "../system-settings.css";
import "../themes/agency-settings.css";
import "./bots.css";

function Instructions() {
  const [mode, choose] = useState<"onebot" | "standalone">("onebot");
  return (
    <details className="bot-guide">
      <summary>
        <ChevronRight size={16} />
        如何接入骰娘？
      </summary>
      <div className="p-actions" role="group" aria-label="接入方式">
        <button
          type="button"
          aria-pressed={mode === "onebot"}
          className={"p-btn small" + (mode === "onebot" ? " primary" : "")}
          onClick={() => choose("onebot")}
        >
          OneBot v11
        </button>
        <button
          type="button"
          aria-pressed={mode === "standalone"}
          className={"p-btn small" + (mode === "standalone" ? " primary" : "")}
          onClick={() => choose("standalone")}
        >
          Dice! 独立版
        </button>
      </div>
      <ol>
        <li>在运行骰娘的设备上安装 Node.js 22 或更高版本。将下载的连接器放在单独的目录中。</li>
        <li>
          在该目录中生成连接包。
          <code>
            node dice-bridge-connector.mjs {mode === "onebot" ? "init-onebot" : "init"}{" "}
            {location.origin} "我的骰娘"
          </code>
        </li>
        <li>
          {mode === "onebot"
            ? "在已有骰娘中添加 OneBot v11 正向 WebSocket 连接，地址为 ws://127.0.0.1:3211/，访问令牌使用本地配置中的 onebot.accessToken。"
            : "需要已安装的 Dice! 独立版运行环境。按本地服务地址配置 connector-config.json，独立版套件已生成连接包时可跳过初始化。"}
          启动连接器。<code>node dice-bridge-connector.mjs connector-config.json</code>
        </li>
        <li>
          在这里导入 <b>connection.json</b>，刷新查看最近连接时间。发起新桌时选择这位骰娘。
        </li>
      </ol>
      <p>
        连接包包含私密凭据，请勿转发。不要上传
        connector-config.json。名称和说明可以在这里修改，运行方式及连接地址在骰娘设备上配置。
      </p>
    </details>
  );
}
export function BotManager({ scope }: { scope: DiceBot["scope"] }) {
  const { bots, loading, error, refresh } = useDiceBots();
  const global = scope === "global";
  const list = bots.filter((b) => b.scope === scope);
  const [editing, edit] = useState<string>();
  const [busy, work] = useState(false);
  const [notice, note] = useState("");
  const [failure, fail] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const limit = !global && list.length >= 5;
  async function run(fn: () => Promise<string>, reload = true) {
    if (busy) return;
    const gen = sessionGeneration();
    work(true);
    fail("");
    note("");
    try {
      const text = await fn();
      if (!isCurrentSession(gen)) return;
      note(text);
      if (reload) {
        edit(undefined);
        await refresh();
      }
    } catch (e) {
      if (isCurrentSession(gen)) fail(e instanceof Error ? e.message : "操作未完成，请重试。");
    } finally {
      if (isCurrentSession(gen)) work(false);
    }
  }
  async function upload(f: File) {
    const gen = sessionGeneration();
    if (f.size > 8192) throw Error("请选择不超过 8 KiB 的 connection.json。");
    let pack: DiceConnectionPackage;
    try {
      pack = JSON.parse(await f.text());
    } catch {
      throw Error("连接包无法解析，请选择连接器生成的 connection.json。");
    }
    if (!isCurrentSession(gen)) return "";
    if (
      pack?.format !== "agencyos.dice-connection/v1" ||
      typeof pack.name !== "string" ||
      !pack.bridgeId ||
      !pack.bridgeToken
    )
      throw Error("文件格式不正确，请选择 connection.json。");
    if (
      global &&
      !confirm(`将「${pack.name}」发布为平台级骰娘？所有支持外部骰娘的桌主持人均可选用。`)
    )
      return "";
    const added = await importDiceBot(pack, scope);
    return `已添加「${added.name}」，开桌时即可选择。`;
  }
  function save(e: FormEvent<HTMLFormElement>, bot: DiceBot) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void run(async () => {
      const result = await updateDiceBot(
        bot.id,
        String(form.get("name")).trim(),
        String(form.get("description")).trim(),
      );
      return `已保存「${result.name}」的设置。`;
    });
  }
  return (
    <section className="p-card sys-panel bot-manager">
      <div className="sys-heading">
        <div>
          <h2>{global ? "平台级骰娘" : "个人连接"}</h2>
          <p>
            {global
              ? "所有主持人开桌时均可选用。仅平台 GM 能添加、编辑和撤销平台级骰娘。"
              : "仅你能在自己主持的桌选用这些骰娘，入座玩家共用。"}
          </p>
        </div>
        <span className="sys-tag">
          {global ? `${list.length} 个连接` : `${list.length} / 5 个连接`}
        </span>
      </div>
      <div className="p-actions">
        <input
          type="file"
          hidden
          ref={file}
          aria-label="连接包文件"
          accept=".json,application/json"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void run(() => upload(f));
          }}
        />
        <button
          className="p-btn primary"
          disabled={busy || loading || limit || !!editing}
          onClick={() => file.current?.click()}
        >
          <Upload size={16} />
          导入连接包
        </button>
        <button
          className="p-btn"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await downloadDiceConnector();
              return "已下载连接器，展开接入说明查看下一步。";
            }, false)
          }
        >
          <Download size={16} />
          下载连接器
        </button>
        <button
          className="p-btn"
          disabled={busy || loading || !!editing}
          onClick={() => {
            fail("");
            note("");
            void refresh();
          }}
        >
          <RefreshCw size={16} />
          刷新状态
        </button>
      </div>
      <Instructions />
      {limit && <p>个人骰娘已达上限，请先撤销不再使用的连接。</p>}
      {(error || failure) && (
        <div role="alert" className="p-alert error">
          {failure || error}
        </div>
      )}
      {notice && (
        <div role="status" className="sys-success">
          {notice}
        </div>
      )}
      {loading ? (
        <p role="status">正在读取连接…</p>
      ) : !error && !list.length ? (
        <div className="bot-empty">
          <Bot size={32} />
          <strong>暂无{global ? "平台级" : "个人"}骰娘</strong>
          <p>已有 connection.json 可直接导入。没有连接包时，先下载连接器。</p>
        </div>
      ) : (
        <div className="sys-list">
          {list.map((b) => (
            <div key={b.id} className="sys-policy">
              {editing === b.id ? (
                <form className="sys-form" onSubmit={(e) => save(e, b)}>
                  <label>
                    骰娘名称
                    <input
                      name="name"
                      className="p-input"
                      required
                      pattern=".*\S.*"
                      maxLength={80}
                      defaultValue={b.name}
                    />
                  </label>
                  <label>
                    使用说明（选填，选用时可见）
                    <textarea
                      name="description"
                      className="p-textarea"
                      maxLength={200}
                      defaultValue={b.description ?? ""}
                      placeholder="例如：支持的规则、常用指令或在线时间"
                    />
                  </label>
                  <div className="p-actions">
                    <button className="p-btn primary" disabled={busy}>
                      保存设置
                    </button>
                    <button
                      type="button"
                      className="p-btn"
                      disabled={busy}
                      onClick={() => {
                        edit(undefined);
                        fail("");
                      }}
                    >
                      取消
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div>
                    <strong>{b.name}</strong> <span className="sys-tag">{modeName(b)}</span>
                    {b.description && <p>{b.description}</p>}
                    <small>{connectionStatus(b)}</small>
                  </div>
                  <div className="p-actions">
                    <button
                      className="p-btn small"
                      disabled={busy || !!editing}
                      onClick={() => {
                        edit(b.id);
                        note("");
                        fail("");
                      }}
                    >
                      <Pencil size={14} />
                      编辑
                    </button>
                    <button
                      className="p-btn small danger"
                      disabled={busy || !!editing}
                      onClick={() => {
                        if (
                          confirm(
                            `撤销「${b.name}」？已选用的桌将恢复内置掷骰。旧连接包不能再次导入。`,
                          )
                        )
                          void run(async () => {
                            await revokeDiceBot(b.id);
                            return `已撤销「${b.name}」。`;
                          });
                      }}
                    >
                      <Unplug size={14} />
                      撤销
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
export default function MyDiceBots() {
  const { sessionGen } = useAuth();
  return (
    <div className="sys-settings bot-page">
      <div className="p-head">
        <div>
          <h1>我的骰娘</h1>
          <p>管理 Dice! 独立版和 OneBot v11 连接。</p>
        </div>
      </div>
      <BotManager key={sessionGen} scope="personal" />
    </div>
  );
}
