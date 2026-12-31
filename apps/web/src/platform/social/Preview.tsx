import { lazy, Suspense } from "react";
import { usePlatform } from "../PlatformProvider";
import type { Preview } from "./api";
const GenericPreview = lazy(() => import("./GenericPreview"));
const CocPreview = lazy(() => import("./CocPreview"));
export default function PreviewPanel({ data, onClose }: { data: Preview; onClose: () => void }) {
  const { room } = data;
  const module = usePlatform().moduleById(room.module);
  const Form = room.module === "coc7" ? CocPreview : GenericPreview;
  return (
    <div style={{ overflowWrap: "anywhere" }}>
      <h3>{room.title}</h3>
      <p>
        {[
          module?.name ?? room.module,
          room.ruleSet,
          room.visibility === "unlisted" ? "非公开" : "公开",
          room.schedule,
          room.slots !== undefined ? `剩余 ${room.slots} 席` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {data.summary && <p style={{ whiteSpace: "pre-wrap" }}>{data.summary}</p>}
      <p>
        预览不占座。请在 {new Date(data.expiresAt).toLocaleTimeString()}{" "}
        前提交，过期请重新查看邀请。
      </p>
      <Suspense fallback={<p role="status">正在读取报名条件…</p>}>
        <Form data={data} onClose={onClose} />
      </Suspense>
    </div>
  );
}
