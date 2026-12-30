import { jsonBody } from "../../contract.js";
import type { PublishedContract } from "../../rule-readiness.js";
import { musicCommandWithoutImportSchema } from "./contract.js";

/** Keep the ordinary music controls but publish no NetEase operations on this instance. */
export function omitNeteaseCandidate(document: PublishedContract) {
  const root = "/tables/{id}/music";
  delete document.paths[`${root}/netease`];
  const contract = document as PublishedContract & {
    components: { schemas: Record<string, unknown> };
  };
  delete contract.components.schemas.TableMusicNetease;
  const patch = document.paths[root]?.patch as Record<string, unknown> | undefined;
  if (patch) patch.requestBody = jsonBody(musicCommandWithoutImportSchema, "patch", root);
}
