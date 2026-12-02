import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { BookOpen, LockKeyhole, Plus, X } from "lucide-react";
import { Empty } from "./agency/Empty";
import { Loading, Modal, Notice } from "./ui";
import { taApi, taPost, ApiError } from "./api";
import { useResource } from "./useResource";
import { WorkLife } from "./WorkLife";
import type { WorkLifeValue } from "./WorkLife";

type Milestone = { position: number; code: string; unlocked: boolean; title?: string };
type Penalty = { count: number; commendations: number; demerits: number; message: string };
type Access = {
  characterId: string;
  version: number;
  unlockedCodes: string[];
  documents: { code: string; title: string; access: string }[];
  tracks: { id: string; name: string; milestones: Milestone[] }[];
  peekableCodes: string[];
  peekCount: number;
  nextPeek: Penalty | null;
};
type Document = {
  code: string;
  title: string;
  sourceCommit: string | null;
  sourceInfo?: { title: string; url: string; capturedAt: string; sha256: string; sourceId: string };
  sections: { sourceId: string; printedPages: string | null; markdown: string }[];
  accessMode?: string;
  penalty?: Penalty;
};
const trackNames: Record<string, string> = {
  competency: "公司职能",
  reality: "现实身份",
  anomaly: "异常共鸣",
};
const accessNames: Record<string, string> = {
  initial: "初始开放",
  track: "轨道解锁",
  privilege: "总经理特许",
};

function DocumentContent({ document, gm }: { document: Document; gm: boolean }) {
  return (
    <div className="rule-document-reader">
      {gm && (
        <Notice kind="info">
          GM 预览。阅读不会改变员工授权，也不会自动执行文档内的成长或退休效果。
        </Notice>
      )}
      {document.sections.map((section) => (
        <section className="rule-document-section" key={section.sourceId}>
          <div className="rule-document-source">
            {section.sourceId}
            {section.printedPages ? ` · 印刷页 ${section.printedPages}` : ""}
          </div>
          <Markdown
            remarkPlugins={[remarkGfm]}
            skipHtml
            disallowedElements={["img"]}
            components={{
              a: ({ children }) => <span>{children}</span>,
              table: ({ children }) => (
                <div className="rule-document-table">
                  <table>{children}</table>
                </div>
              ),
            }}
          >
            {section.markdown}
          </Markdown>
        </section>
      ))}
      <p className="rule-document-attribution">
        非官方中文译稿 · 原作 Haunted Table / Caleb Zane Huett / Sean Ireland。
        {document.sourceInfo ? (
          <>
            中文来源：
            <a href={document.sourceInfo.url} target="_blank" rel="noopener noreferrer">
              {document.sourceInfo.title}
            </a>{" "}
            · {document.sourceInfo.sourceId} · 收录于{" "}
            {new Date(document.sourceInfo.capturedAt).toLocaleDateString("zh-CN")}。
          </>
        ) : (
          <>
            中文来源：p33333333333333l/triangle-agency-zh（v22），基线{" "}
            {document.sourceCommit?.slice(0, 7)}（旧译补充）。
          </>
        )}
        仅展示当前代码片段；译稿遮挡与原文警告保持原样。
      </p>
    </div>
  );
}

export function WorkLifeDocuments({
  value,
  onChange,
  readOnly,
  characterId,
  version,
  permissions,
  onPermissionsChange,
  dirty,
  onReloadCard,
  timeBudget = 0,
  timeSpent = 0,
}: {
  value: WorkLifeValue;
  onChange: (value: WorkLifeValue) => void;
  readOnly: boolean;
  characterId?: string;
  version: number;
  permissions: string[];
  onPermissionsChange: (codes: string[]) => void;
  dirty: boolean;
  onReloadCard: () => Promise<void>;
  timeBudget?: number;
  timeSpent?: number;
}) {
  const resource = useResource<Access>(
    readOnly ? "/ta/documents" : `/ta/gm/characters/${characterId}/documents`,
  );
  const previousVersion = useRef(version),
    readRequest = useRef(0);
  const [reading, setReading] = useState<{ code: string; data?: Document; error?: string } | null>(
    null,
  );
  const [grant, setGrant] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [budget, setBudget] = useState(timeBudget);
  const [mark, setMark] = useState<{ track: string; position: number; operationId: string } | null>(
    null,
  );
  const [peekNotice, setPeekNotice] = useState<{ code: string; data: Document } | null>(null),
    [peekCode, setPeekCode] = useState("");
  const peekRequest = useRef<{ code: string; operationId: string; expectedCount: number } | null>(
      null,
    ),
    peeking = useRef(false);
  const timeOperation = useRef(crypto.randomUUID());
  useEffect(() => {
    setBudget(timeBudget);
  }, [timeBudget]);
  useEffect(() => {
    if (previousVersion.current !== version) {
      previousVersion.current = version;
      void resource.reload();
    }
  }, [version, resource.reload]);
  useEffect(() => {
    if (resource.data && resource.data.version > version && !dirty) void onReloadCard();
  }, [resource.data, version, dirty, onReloadCard]);
  useEffect(
    () => () => {
      readRequest.current++;
    },
    [],
  );
  const codes = resource.data?.unlockedCodes ?? [];
  const currentTrackCodes = new Set(
    resource.data?.tracks.flatMap((track) =>
      track.milestones
        .filter((m) => value?.[track.id]?.[m.position - 1] === "marked")
        .map((m) => m.code),
    ) ?? [],
  );
  async function open(code: string) {
    const generation = ++readRequest.current;
    setReading({ code });
    try {
      const data = await taApi<Document>(`/documents/${encodeURIComponent(code)}`);
      if (generation === readRequest.current) setReading({ code, data });
    } catch (e) {
      if (generation === readRequest.current) setReading({ code, error: (e as Error).message });
    }
  }
  const addGrant = () => {
    const code = grant.trim().toUpperCase();
    if (!/^[A-Z]\d{1,2}$/.test(code)) {
      setError("请输入文档代码，例如 H4。");
      return;
    }
    onPermissionsChange([...new Set([...permissions, code])]);
    setGrant("");
    setError("");
  };
  async function mutate(path: string, body: unknown, done: () => void) {
    setBusy(true);
    setError("");
    try {
      await taPost(path, body);
      done();
      await onReloadCard();
      await resource.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function askPeek(code: string) {
    if (peeking.current || busy) return;
    setError("");
    if (!resource.data?.nextPeek) {
      setError("调阅暂时无法完成，请联系总经理。");
      return;
    }
    if (dirty) {
      setError("请先保存其他档案修改，再进行受限文档调阅。");
      return;
    }
    // Keep the operation ID after an uncertain network failure so retrying cannot charge twice.
    const request =
      peekRequest.current?.code === code
        ? peekRequest.current
        : { code, operationId: crypto.randomUUID(), expectedCount: resource.data.peekCount };
    peekRequest.current = request;
    peeking.current = true;
    setBusy(true);
    try {
      const data = await taPost<Document>(`/documents/${encodeURIComponent(code)}/peek`, {
        operationId: request.operationId,
        expectedCount: request.expectedCount,
      });
      peekRequest.current = null;
      if (data.accessMode === "peek" && data.penalty) setPeekNotice({ code, data });
      else setReading({ code, data });
      await onReloadCard();
      await resource.reload();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && e.status === 409) {
        peekRequest.current = null;
        await resource.reload();
      }
    } finally {
      peeking.current = false;
      setBusy(false);
    }
  }
  function acknowledgePeek() {
    if (!peekNotice) return;
    setReading(peekNotice);
    setPeekNotice(null);
  }
  return (
    <>
      {error && <Notice>{error}</Notice>}
      <section className="time-budget" aria-label="幕间时间">
        <div>
          <b>可花幕间时间：{timeBudget}</b>
          <span>已花生涯时间：{timeSpent} / 30</span>
        </div>
        {readOnly ? (
          <p>
            总经理分配后，点击任一轨道最前面的空格标记。每次消耗 1
            时间并划去另外两轨的末尾空格。任务奖励成长不消耗额度。
          </p>
        ) : (
          <div className="time-allocation">
            <label>
              可花幕间时间
              <input
                type="number"
                min={0}
                max={30 - timeSpent}
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
              />
            </label>
            <button
              className="button secondary small"
              disabled={busy || dirty || budget === timeBudget}
              onClick={() =>
                mutate(
                  `/gm/characters/${characterId}/work-life/time`,
                  { version, availableTime: budget, operationId: timeOperation.current },
                  () => {
                    timeOperation.current = crypto.randomUUID();
                  },
                )
              }
            >
              分配幕间时间
            </button>
          </div>
        )}
        {dirty && <p className="muted">请先保存当前档案修改，再标记轨道、分配时间或偷看文档。</p>}
      </section>
      <WorkLife
        value={value}
        onChange={onChange}
        readOnly={readOnly}
        unlockedCodes={codes}
        onReadDocument={(code) => void open(code)}
        canMark={timeBudget > 0 && !dirty && !busy}
        onMark={(track, position) => setMark({ track, position, operationId: crypto.randomUUID() })}
      />
      <section className="character-documents" aria-label="个人授权文档">
        <div className="section-title">
          <div>
            <h2>
              <BookOpen size={22} />
              个人授权文档
            </h2>
            <p>标记代码格才解锁，划去不算；A1 初始开放。GM 也可特许指定代码，无需标记对应格子。</p>
          </div>
          <button className="button secondary small" onClick={() => resource.reload()}>
            刷新文档
          </button>
        </div>
        {resource.error && <Notice>{resource.error}</Notice>}
        {dirty && resource.data && resource.data.version > version && (
          <Notice kind="info">
            档案已在其他操作中更新，当前未保存内容已保留。请处理修改后重新载入。
          </Notice>
        )}
        {resource.loading ? (
          <Loading label="正在核验阅读权限…" />
        ) : (
          resource.data && (
            <>
              <h3>已开放阅读 · {codes.length} 份</h3>
              <div className="unlocked-document-list">
                {resource.data.documents.map((doc) => (
                  <button
                    className="document-entry"
                    key={doc.code}
                    onClick={() => void open(doc.code)}
                  >
                    <span>{doc.code}</span>
                    <div>
                      {doc.title}
                      <small>{accessNames[doc.access] ?? "已授权"} · 点击阅读全文</small>
                    </div>
                    <BookOpen size={18} />
                  </button>
                ))}
              </div>
              {!codes.length && <Empty title="暂无已授权文档" />}
              <h3>轨道解锁门槛</h3>
              <div className="document-milestones">
                {resource.data.tracks.map((track) => (
                  <section key={track.id}>
                    <h4>{track.name}</h4>
                    {track.milestones.map((m) => (
                      <button
                        key={m.code}
                        className={`document-milestone ${m.unlocked ? "is-unlocked" : ""}`}
                        onClick={() =>
                          m.unlocked || !readOnly ? void open(m.code) : askPeek(m.code)
                        }
                        aria-label={`${m.unlocked ? "阅读" : readOnly ? "偷看" : "GM预览"} ${m.code}，${track.name}第${m.position}格`}
                      >
                        <span>第 {m.position} 格</span>
                        <b>{m.code}</b>
                        <small>
                          {m.unlocked ? <BookOpen size={14} /> : <LockKeyhole size={14} />}{" "}
                          {m.unlocked ? "已解锁" : readOnly ? "受限 · 偷看" : "GM 预览"}
                        </small>
                      </button>
                    ))}
                  </section>
                ))}
              </div>
            </>
          )
        )}
        {readOnly && resource.data && (
          <div className="peek-documents">
            <h3>受限档案调阅</h3>
            <div className="document-grant-input">
              <label>
                文档代码
                <select
                  value={peekCode}
                  disabled={busy}
                  onChange={(e) => setPeekCode(e.target.value)}
                >
                  <option value="">选择受限文档代码</option>
                  {resource.data.peekableCodes
                    .filter((code) => !codes.includes(code))
                    .map((code) => (
                      <option key={code}>{code}</option>
                    ))}
                </select>
              </label>
              <button
                className="button secondary small"
                disabled={!peekCode || busy || dirty}
                onClick={() => void askPeek(peekCode)}
              >
                {busy && peeking.current ? "正在调阅…" : "尝试偷看"}
              </button>
            </div>
          </div>
        )}
        {!readOnly && (
          <div className="document-grants">
            <h3>特许 · 文档授权管理</h3>
            <p className="muted">
              可直接特许任何有效文档代码，员工无需标记对应轨道格。保存档案后生效，不改变轨道。A1
              和当前已标记代码格保留。
            </p>
            <div className="document-grant-input">
              <label>
                特许文档代码
                <input
                  value={grant}
                  maxLength={3}
                  placeholder="例如 H4"
                  onChange={(e) => setGrant(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addGrant();
                    }
                  }}
                />
              </label>
              <button className="button secondary small" onClick={addGrant}>
                <Plus size={14} />
                添加特许
              </button>
            </div>
            <div className="document-grant-list">
              {permissions.map((code) => (
                <span key={code}>
                  {code}
                  <button
                    className="icon-button"
                    disabled={code === "A1" || currentTrackCodes.has(code)}
                    aria-label={`移除 ${code} 特许`}
                    onClick={() => onPermissionsChange(permissions.filter((c) => c !== code))}
                  >
                    <X size={13} />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}
      </section>
      {mark && (
        <Modal
          title="花费幕间时间"
          onClose={() => {
            if (!busy) setMark(null);
          }}
        >
          <p>
            花费 1 幕间时间，标记{trackNames[mark.track]}第 {mark.position}{" "}
            格。另两条轨道各自最后一个空格将永久划去。
          </p>
          <p>该格主要收益与特殊文档收益由总经理核定。</p>
          {error && <Notice>{error}</Notice>}
          <div className="form-actions">
            <button className="button secondary" disabled={busy} onClick={() => setMark(null)}>
              取消
            </button>
            <button
              className="button primary"
              disabled={busy}
              onClick={() =>
                mutate("/characters/me/work-life/mark", { ...mark, version }, () => setMark(null))
              }
            >
              {busy ? "正在标记…" : "确认标记"}
            </button>
          </div>
        </Modal>
      )}
      {peekNotice && (
        <Modal
          title={`AgencyOS · ${peekNotice.data.penalty!.count === 1 ? "谴责通知" : peekNotice.data.penalty!.count === 2 ? "警告通知" : "处分决定"}`}
          onClose={acknowledgePeek}
        >
          <Notice>{peekNotice.data.penalty!.message}</Notice>
          <div className="form-actions">
            <button autoFocus className="button primary" onClick={acknowledgePeek}>
              我已了解
            </button>
          </div>
        </Modal>
      )}
      {reading && (
        <Modal
          title={`文档 ${reading.code}`}
          onClose={() => {
            readRequest.current++;
            setReading(null);
          }}
        >
          {reading.error ? (
            <Notice>
              {reading.error}
              <button className="inline-action" onClick={() => void open(reading.code)}>
                重试
              </button>
            </Notice>
          ) : reading.data ? (
            <DocumentContent document={reading.data} gm={!readOnly} />
          ) : (
            <Loading label="正在调阅文档…" />
          )}
        </Modal>
      )}
    </>
  );
}
