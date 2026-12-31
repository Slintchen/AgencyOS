import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FileSpreadsheet, UserPlus } from "lucide-react";
import { isCurrentSession } from "../api";
import { useAuth } from "../Auth";
import { listSheets } from "./api";
import { joinCandidates, multiclassSeats, seatLabel } from "./rule-sets";
import type { GenericTable, Sheet, SheetKind } from "./types";

export type JoinChoice = { password?: string; sheetId?: string };

/** Both paths use only the player's sheets. A preview has no roster or table read access. */
export function GenericJoinForm({
  table,
  seatedKind,
  multiclass,
  busy,
  onJoin,
  preview = false,
}: {
  table: Pick<GenericTable, "module" | "npcs" | "private" | "allowMulticlass">;
  seatedKind?: SheetKind;
  multiclass: boolean;
  busy: boolean;
  onJoin: (choice: JoinChoice) => Promise<void>;
  preview?: boolean;
}) {
  const { user, sessionGen } = useAuth();
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [password, setPassword] = useState("");
  const [pick, setPick] = useState("");
  const passwordId = preview ? "preview-join-password" : "join-table-pw";
  const sheetId = preview ? "preview-join-sheet" : "join-table-sheet";

  useEffect(() => {
    if (!seatedKind || !user?.id || !isCurrentSession(sessionGen)) return;
    let live = true;
    void listSheets(table.module)
      .then((list) => {
        if (!live || !isCurrentSession(sessionGen)) return;
        setSheets(list);
        setError("");
      })
      .catch((e: unknown) => {
        if (!live || !isCurrentSession(sessionGen)) return;
        setSheets(null);
        setPick("");
        setError(e instanceof Error ? e.message : "读取角色卡失败。");
      });
    return () => {
      live = false;
    };
  }, [table.module, seatedKind, user?.id, sessionGen, reload]);

  const { candidates, blocked } =
    seatedKind && sheets
      ? multiclassSeats(joinCandidates(sheets, table, seatedKind, user?.id), table, multiclass)
      : { candidates: [], blocked: [] };
  const required = seatedKind?.seat === "required";
  const selected = candidates.some((s) => s.id === pick)
    ? pick
    : required
      ? (candidates[0]?.id ?? "")
      : "";
  const disabled = busy || (required && !selected);

  return (
    <>
      {error && (
        <div className="p-alert error" role="alert">
          读取角色卡失败：{error} 请刷新重试。
        </div>
      )}
      {seatedKind?.ruleSet && (
        <p role="status">
          本桌只接受 {seatedKind.ruleSet} 规则的角色卡。
          {sheets && !candidates.length && !blocked.length && "你还没有可以入座的同版角色卡。"}
        </p>
      )}
      {blocked.length > 0 && (
        <div className="p-alert warn" role="status">
          本桌不允许兼职，你有 {blocked.length} 张兼职角色卡不能入座。请选择单职业角色卡。
        </div>
      )}
      <form
        data-android-directory="join"
        onSubmit={(event) => {
          event.preventDefault();
          if (disabled || !isCurrentSession(sessionGen)) return;
          void onJoin({
            password: table.private ? password : undefined,
            sheetId: selected || undefined,
          });
        }}
        style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}
      >
        {table.private && (
          <div className="p-field" style={{ marginBottom: 0, minWidth: 0, flex: "1 1 200px" }}>
            <label htmlFor={passwordId}>房间密码</label>
            <input
              id={passwordId}
              type="password"
              className="p-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={4}
              maxLength={64}
              disabled={busy}
              autoComplete="off"
            />
          </div>
        )}
        {seatedKind && (
          <div className="p-field" style={{ marginBottom: 0, minWidth: 0, flex: "1 1 240px" }}>
            <label htmlFor={sheetId}>携卡入座（{required ? "必选" : "可选"}）</label>
            <select
              id={sheetId}
              className="p-select"
              value={selected}
              onChange={(e) => setPick(e.target.value)}
              required={required}
              disabled={busy || !candidates.length}
            >
              {!required && <option value="">不带卡加入</option>}
              {required && !candidates.length && (
                <option value="">
                  {error ? "读取失败" : sheets ? "暂无可用角色卡" : "正在读取角色卡…"}
                </option>
              )}
              {candidates.map((s) => (
                <option key={s.id} value={s.id}>
                  {seatLabel(s, multiclass)}
                  {seatedKind.ruleSet && ` · ${seatedKind.ruleSet}`}
                </option>
              ))}
              {blocked.map((s) => (
                <option key={s.id} value={s.id} disabled>
                  {seatLabel(s, multiclass)} · 不能入座
                </option>
              ))}
            </select>
          </div>
        )}
        <button type="submit" className="p-btn primary" disabled={disabled}>
          <UserPlus size={15} />
          {busy ? "正在加入…" : "加入本桌"}
        </button>
        {seatedKind && sheets && !candidates.length && (
          <Link
            className="p-btn small"
            target={preview ? "_blank" : undefined}
            rel={preview ? "noopener noreferrer" : undefined}
            to={`/workspace/modules/${encodeURIComponent(table.module)}/sheets${seatedKind.ruleSet ? `?ruleSet=${encodeURIComponent(seatedKind.ruleSet)}` : ""}`}
          >
            <FileSpreadsheet size={14} />
            先去创建角色卡
          </Link>
        )}
        {preview && seatedKind && (
          <button
            type="button"
            className="p-btn small"
            disabled={busy || (!sheets && !error)}
            onClick={() => {
              setSheets(null);
              setError("");
              setReload((n) => n + 1);
            }}
          >
            刷新角色卡
          </button>
        )}
      </form>
    </>
  );
}
