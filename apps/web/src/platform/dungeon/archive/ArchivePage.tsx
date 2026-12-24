import { Link, useParams, useSearchParams } from "react-router-dom";
import { usePlatform } from "../../PlatformProvider";
import { archiveEditions, hasArchive } from "./availability";
import { ArchiveFrame } from "./ArchiveFrame";
import "./archive.css";

export default function ArchivePage() {
  const { moduleId } = useParams();
  const [params] = useSearchParams();
  const { moduleById, hasCapability, loading, error, refreshModules } = usePlatform();
  const module = moduleById(moduleId);
  if (loading && !module)
    return (
      <div className="p-empty" role="status">
        正在读取档案馆…
      </div>
    );
  if (!moduleId || !hasArchive(module, hasCapability)) {
    return (
      <div className="p-empty">
        <h3>{error ? "暂时无法读取模块信息" : "当前模块未开放档案馆"}</h3>
        {error && (
          <button type="button" className="p-btn" onClick={() => void refreshModules()}>
            重新读取
          </button>
        )}
        <Link className="p-btn" to="/workspace">
          返回模块大厅
        </Link>
      </div>
    );
  }
  const editions = archiveEditions(module);
  const edition = editions.find((value) => value === params.get("edition")) ?? editions[0];
  return (
    <section className="dg-archive-page" aria-label="档案馆">
      <ArchiveFrame moduleId={moduleId} edition={edition} />
    </section>
  );
}
