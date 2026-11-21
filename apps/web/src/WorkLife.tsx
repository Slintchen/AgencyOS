type TrackState = "empty" | "marked" | "struck";
export type WorkLifeValue = Record<string, TrackState[]>;
const trackNames = { competency: "公司职能", reality: "现实身份", anomaly: "异常共鸣" };
const trackCodes: Record<string, Record<number, string>> = {
  competency: {
    3: "A3",
    6: "D4",
    9: "G3",
    12: "J3",
    15: "N3",
    18: "Q3",
    21: "T3",
    24: "W8",
    27: "Y2",
  },
  reality: {
    1: "C4",
    4: "L11",
    8: "E2",
    10: "O4",
    14: "T6",
    16: "V2",
    20: "X3",
    22: "H5",
    26: "E3",
  },
  anomaly: {
    1: "H4",
    2: "H3",
    5: "U2",
    7: "X2",
    11: "N1",
    13: "Q2",
    17: "L10",
    19: "G8",
    23: "A7",
  },
};
const stateNames = { empty: "空白", marked: "已标记", struck: "已划去" };
const nextState: Record<TrackState, TrackState> = {
  empty: "marked",
  marked: "struck",
  struck: "empty",
};
// Paper sheet order: 1–15 left to right, then 30–16 left to right.
const positions = [
  ...Array.from({ length: 15 }, (_, i) => i),
  ...Array.from({ length: 15 }, (_, i) => 29 - i),
];

export function WorkLife({
  value,
  onChange,
  readOnly = false,
  unlockedCodes = [],
  onReadDocument,
  onMark,
  canMark = false,
}: {
  value: WorkLifeValue;
  onChange: (value: WorkLifeValue) => void;
  readOnly?: boolean;
  unlockedCodes?: string[];
  onReadDocument?: (code: string) => void;
  onMark?: (track: string, position: number) => void;
  canMark?: boolean;
}) {
  return (
    <>
      <div className="section-title">
        <div>
          <h2>工作 / 生活平衡</h2>
          <p>
            {readOnly
              ? "使用 GM 分配的幕间时间，按顺序标记所选轨道最前面的空格；另外两轨最后面的空格会自动划去。"
              : "管理层修正：点击格子切换状态并保存。普通成长由员工花费幕间时间；奖励成长在任务结算时发放。"}
          </p>
        </div>
      </div>
      <div className="worklife-legend" aria-label="轨道状态图例">
        {(["empty", "marked", "struck"] as const).map((state) => (
          <span key={state}>
            <i className={`track-swatch track-state-${state}`} aria-hidden="true" />
            {stateNames[state]}
          </span>
        ))}
      </div>
      {Object.entries(trackNames).map(([key, name]) => {
        const values = value?.[key] ?? Array<TrackState>(30).fill("empty");
        return (
          <section className={`worklife-section ${key}`} key={key} aria-label={`${name}轨道`}>
            <header>
              <h3>
                <span className={`mini-arc ${key}`}>
                  {key === "competency" ? "C" : key === "reality" ? "R" : "A"}
                </span>
                {name}轨道
              </h3>
              <span>
                {values.filter((v) => v === "marked").length} / 30 已标记 ·{" "}
                {values.filter((v) => v === "struck").length} 已划去
              </span>
            </header>
            <p className="worklife-direction">
              上排 1 → 15，下排 30 ← 16<span> · 窄屏可左右滑动查看完整轨道</span>
            </p>
            <div
              className="worklife-track-scroll"
              role="region"
              aria-label={`${name}的30格成长记录`}
              tabIndex={0}
            >
              <div className="worklife-track">
                {positions.map((i) => {
                  const state = values[i] ?? "empty";
                  const code = trackCodes[key][i + 1];
                  const canRead = !!code && unlockedCodes.includes(code) && !!onReadDocument;
                  const markNext =
                    readOnly &&
                    canMark &&
                    !!onMark &&
                    i === values.findIndex((state) => state === "empty");
                  const label = `${name}第${i + 1}格：${stateNames[state]}${code ? `，${code}，${canRead ? "已解锁" : "未解锁"}` : ""}${markNext ? "，花费 1 幕间时间标记" : readOnly && canRead ? "，点击阅读" : ""}`;
                  return (
                    <button
                      key={i}
                      type="button"
                      className={`track-box track-state-${state} ${canRead ? "track-document-readable" : ""} ${markNext ? "track-next" : ""}`}
                      disabled={readOnly && !canRead && !markNext}
                      aria-label={label}
                      title={label}
                      onClick={() =>
                        markNext
                          ? onMark!(key, i + 1)
                          : readOnly && canRead
                            ? onReadDocument!(code)
                            : onChange({
                                ...value,
                                [key]: Array.from({ length: 30 }, (_, n) =>
                                  n === i ? nextState[state] : (values[n] ?? "empty"),
                                ),
                              })
                      }
                    >
                      <small>{i + 1}</small>
                      {state === "struck" ? "×" : (code ?? (state === "marked" ? "▲" : ""))}
                    </button>
                  );
                })}
              </div>
            </div>
            <p>
              {key === "competency"
                ? "主要收益：任意素质 QA 上限 +1（最多 9），嘉奖 +3。"
                : key === "reality"
                  ? "主要收益：提高一段关系的连接，并按关系网重复收益。"
                  : "选择练习或被认知，并依照已解锁文档推进。"}
            </p>
          </section>
        );
      })}
    </>
  );
}
