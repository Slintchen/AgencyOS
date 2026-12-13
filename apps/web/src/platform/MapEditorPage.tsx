import { MapEditor } from "./tactical-map/MapEditor";
import "./tactical-map/themed.css";

/** The map editor inside the workspace: it fills the page and takes the workspace's theme. */
export default function MapEditorPage() {
  return (
    <div className="platform-tool-page">
      <MapEditor embedded />
    </div>
  );
}
