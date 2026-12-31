import { useState } from "react";
import { CocModal } from "./shared";
import { bouts, creditAt, money, tiers, type Era } from "./quickReference";
import "./quickReference.css";

export function CocRules({ close }: { close: () => void }) {
  const [madness, setMadness] = useState(true);
  const [die, setDie] = useState(0);
  const [era, setEra] = useState<Era>("1920s");
  const [input, setInput] = useState("");
  const match = creditAt(input, era);
  return (
    <CocModal title="速查表" close={close} wide>
      <div className="coc-reference">
        <div className="ref-switch" role="group" aria-label="选择速查表">
          <button type="button" aria-pressed={madness} onClick={() => setMadness(true)}>
            疯狂速查表
          </button>
          <button type="button" aria-pressed={!madness} onClick={() => setMadness(false)}>
            信誉速查表
          </button>
        </div>
        {madness ? (
          <>
            <div className="ref-die" role="group" aria-label="按 1D10 点数筛选症状">
              <button type="button" aria-pressed={!die} onClick={() => setDie(0)}>
                全部
              </button>
              {bouts.map((_, i) => (
                <button
                  type="button"
                  key={i}
                  aria-pressed={die === i + 1}
                  onClick={() => setDie(i + 1)}
                >
                  {i + 1}
                </button>
              ))}
            </div>
            <table className="ref-bouts" aria-label="疯狂发作症状对照">
              <thead>
                <tr>
                  <th scope="col">1D10</th>
                  <th scope="col">
                    即时症状 <span>战斗中 · 1D10 轮</span>
                  </th>
                  <th scope="col">
                    总结症状 <span>独处或跳过时段 · 1D10 小时</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {bouts.map(
                  ({ immediate, summary }, i) =>
                    (!die || die === i + 1) && (
                      <tr key={i}>
                        <th scope="row">{i + 1}</th>
                        <td>
                          <small>即时 · 1D10 轮</small>
                          <strong>{immediate[0]}</strong>
                          {immediate[1]}
                        </td>
                        <td>
                          <small>总结 · 1D10 小时</small>
                          <strong>{summary[0]}</strong>
                          {summary[1]}
                        </td>
                      </tr>
                    ),
                )}
              </tbody>
            </table>
            <div className="ref-notes">
              <p>
                <b>何时发作</b>：清醒时单次损失 ≥ 5 SAN，INT
                检定成功可判临时疯狂；一天内累计损失达到日初 SAN 的 1/5（向下取整，至少 1
                点），可判不定性疯狂。SAN 归零时优先复核永久性疯狂。
              </p>
              <p>
                <b>发作 → 潜在疯狂 → 恢复与治疗</b>
                ：战斗中按轮查即时症状，独处或跳过一段时间查总结症状。潜伏期再损 SAN
                可能复发。临时疯狂总计 1D10 小时，含总结发作，复发不重掷总时长。不定性疯狂由 KP
                根据治疗与恢复情况裁定。
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="ref-credit-tools">
              <div className="ref-switch" role="group" aria-label="美元年代">
                <button
                  type="button"
                  aria-pressed={era === "1920s"}
                  onClick={() => setEra("1920s")}
                >
                  1920 年代
                </button>
                <button
                  type="button"
                  aria-pressed={era === "modern"}
                  onClick={() => setEra("modern")}
                >
                  现代
                </button>
              </div>
              <label>
                信用评级 CR
                <input
                  inputMode="numeric"
                  placeholder="0–99"
                  value={input}
                  aria-invalid={!!input && !match}
                  onChange={(e) => setInput(e.target.value)}
                />
              </label>
            </div>
            <div role="status" className="ref-result">
              {match ? (
                <>
                  <strong>{match.tier.label}</strong>
                  <span>现金 {money(match.cash)}</span>
                  <span>其他资产 {money(match.assets)}</span>
                  <span>消费水平 {money(match.spending)}</span>
                  <span>{match.tier.travel}</span>
                </>
              ) : input ? (
                "请输入 0 至 99 的整数。"
              ) : (
                "输入信用评级，查看对应的美元金额、住所和出行方式。"
              )}
            </div>
            <table className="ref-credit" aria-label="信用评级与美元资产">
              <thead>
                <tr>
                  <th scope="col">CR</th>
                  <th scope="col">生活水平</th>
                  <th scope="col">现金</th>
                  <th scope="col">其他资产</th>
                  <th scope="col">消费水平</th>
                </tr>
              </thead>
              <tbody>
                {tiers.map((tier, i) => {
                  const max = (tiers[i + 1]?.min ?? 100) - 1;
                  return (
                    <tr key={tier.min} aria-current={match?.tier === tier ? "true" : undefined}>
                      <th scope="row">{max === tier.min ? tier.min : `${tier.min}–${max}`}</th>
                      <td>
                        <strong>{tier.label}</strong>
                      </td>
                      {tier[era].map((amount, k) => (
                        <td key={k}>
                          <small>{["现金", "其他资产", "消费水平"][k]}</small>
                          {money(amount)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="ref-notes">
              <p>
                <b>消费水平</b>
                ：日常小额开销的参考线，不是每天追加的现金。房产、投资等其他资产不能直接当现金使用。
              </p>
              <p>
                金额均为美元。使用其他年代或货币时，以人物卡「资产与生活」中的自定义资产表为准。
              </p>
            </div>
          </>
        )}
      </div>
    </CocModal>
  );
}
