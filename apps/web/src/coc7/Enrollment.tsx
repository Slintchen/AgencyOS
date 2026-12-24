import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { isCurrentSession, post } from "../api";
import { useAuth } from "../Auth";
import { CocError, CocModal } from "./shared";
import type { Card, Profile, Scenario } from "./types";

type Applicant = Scenario["participants"][number];

export function EnrollmentNotice({
  scenario,
  participant,
}: {
  scenario: Scenario;
  participant: Applicant;
}) {
  const { state } = useLocation();
  const { review, characterId, characterName, currentCardVersion } = participant;
  if (review?.cardVersion !== undefined && review.cardVersion !== currentCardVersion)
    return (
      <p className="abyss-review-summary" role="status">
        「{characterName}」在审核后有更新。席位仍保留，请守密人重新审核当前版本。
      </p>
    );
  if (review?.status === "changes_requested") {
    const query = new URLSearchParams({ revise: scenario.id, version: String(scenario.version) });
    return (
      <section className="abyss-enrollment-note" aria-label="退改意见">
        <h3>「{characterName}」需修改 · 已保留席位</h3>
        <p className="abyss-review-note">{review.note}</p>
        <p>无需退出报名。修改后将用你的新副本重新送审，不会覆盖原卡或影响其他桌。</p>
        <Link className="abyss-primary" to={`/coc/characters/${characterId}?${query}`}>
          按意见修改 <ArrowUpRight size={16} />
        </Link>
      </section>
    );
  }
  if (review?.status === "pending" && state?.resubmitted === characterId)
    return (
      <p className="abyss-review-summary" role="status">
        已保留席位，副本 <Link to={`/coc/characters/${characterId}`}>「{characterName}」</Link>
        （档案 {characterId.slice(0, 6).toUpperCase()}）已重新送审，等待守密人审核。
      </p>
    );
  return null;
}

/** Never fall back to editing the source card, even if the link has gone stale. */
export function revisionApplicant(
  scenario: Scenario,
  card: Card,
  me: string | undefined,
  params: URLSearchParams,
) {
  if (
    !me ||
    card.ownerId !== me ||
    scenario.id !== params.get("revise") ||
    String(scenario.version) !== params.get("version") ||
    scenario.status !== "recruiting" ||
    scenario.keeperId === me
  )
    return;
  return scenario.participants.find(
    (p) =>
      p.userId === me &&
      p.characterId === card.id &&
      p.currentCardVersion === card.version &&
      p.review?.status === "changes_requested" &&
      p.review.cardVersion === card.version,
  );
}

export function RevisionNotice({
  scenario,
  participant,
}: {
  scenario: Scenario;
  participant: Applicant;
}) {
  return (
    <section className="abyss-enrollment-note" aria-label="本桌退改副本">
      <h3>《{scenario.title}》· 保位修改</h3>
      <p className="abyss-review-note">守密人：{participant.review?.note}</p>
      <p>
        送审后，本桌改用归你所有的独立副本，后续成长记入副本。原卡及其他桌不变。
        副本继承属性、成长、资源、弹药与伤势，立绘需另行上传。
      </p>
      <p className="abyss-muted">
        {scenario.pointBuy ? `购点上限 ${scenario.pointCap} 点` : "仅接受随机属性卡"}
        {scenario.recommendation && ` · ${scenario.recommendation}`}
      </p>
    </section>
  );
}

export function RevisionConfirm({
  scenario,
  card,
  profile,
  close,
}: {
  scenario: Scenario;
  card: Card;
  profile: Profile;
  close: () => void;
}) {
  const navigate = useNavigate();
  const { sessionGen } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function submit() {
    if (busy || !isCurrentSession(sessionGen)) return;
    setBusy(true);
    setError("");
    try {
      const updated = await post<Scenario>(`/coc7/scenarios/${scenario.id}/resubmit`, {
        version: scenario.version,
        characterId: card.id,
        cardVersion: card.version,
        profile,
      });
      if (!mounted.current || !isCurrentSession(sessionGen)) return;
      const next = updated.participants.find((p) => p.userId === card.ownerId);
      navigate(`/coc/scenarios/${scenario.id}`, {
        replace: true,
        state: { resubmitted: next?.characterId },
      });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <CocModal
      title="确认重新送审"
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="abyss-enrollment-confirm">
        <h3>《{scenario.title}》</h3>
        <p>
          原卡：{card.profile.name}（档案 {card.id.slice(0, 6).toUpperCase()} · 版本 {card.version}
          ）
        </p>
        <p>
          本桌将使用：<strong>{profile.name.trim()}（新副本）</strong>
        </p>
        <p>席位保留，审核回到待审。今后本桌的成长只记入你的副本，原卡不会被覆盖。</p>
        <CocError error={error} />
        {error && (
          <p>
            若提交结果不明或版本已变化，请先
            <Link to={`/coc/scenarios/${scenario.id}`}>返回剧本核对报名</Link>。
          </p>
        )}
        <div className="abyss-actions">
          <button disabled={busy} onClick={close}>
            继续修改
          </button>
          <button className="abyss-primary" disabled={busy} onClick={() => void submit()}>
            {busy ? "正在送审…" : "使用副本重新送审"}
          </button>
        </div>
      </div>
    </CocModal>
  );
}
