import { api, del, download, patch, post } from "../api";
import type { ChannelTo } from "./scene-chat/channels";
import type {
  Contact,
  DiceRoll,
  DiceRollPage,
  DiceVisibility,
  GenericTable,
  GenericTableStatus,
  HostGrant,
  ModuleList,
  ProtocolInfo,
  Sheet,
  SheetActionResult,
  TableChannels,
  TableMessage,
  TableMessagePage,
} from "./types";

export function createOperationId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function fetchProtocol() {
  return api<ProtocolInfo>("/protocol");
}

export function fetchModules() {
  return api<ModuleList>("/modules");
}

export function listTables(moduleId: string, status?: GenericTableStatus, scope?: "mine") {
  const qs = new URLSearchParams({ module: moduleId });
  if (scope) qs.set("scope", scope);
  if (status) qs.set("status", status);
  return api<GenericTable[]>(`/tables?${qs.toString()}`);
}

export function getTable(tableId: string) {
  return api<GenericTable>(`/tables/${encodeURIComponent(tableId)}`);
}

type NewTable = {
  visibility?: "public" | "unlisted";
  module: string;
  title: string;
  ruleSet?: string;
  allowMulticlass?: boolean;
  diceBotId?: string;
  scenarioReleaseId?: string;
  summary?: string;
  password?: string;
};

/** Keep the retry key local: it includes the password and the separately saved default die. */
export function prepareTableCreation(
  input: NewTable,
  previous: { key: string; id: string } | null,
  defaultDie?: number,
) {
  const scenarioReleaseId = input.scenarioReleaseId?.trim().toLowerCase() || undefined;
  if (
    scenarioReleaseId &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      scenarioReleaseId,
    )
  ) {
    throw new Error("请从剧本工作室复制完整的发布号（UUID），或留空不绑定剧本。");
  }
  const request = { ...input, scenarioReleaseId };
  const key = JSON.stringify({ ...request, defaultDie });
  const operation = previous?.key === key ? previous : { key, id: createOperationId() };
  return { request: { ...request, operationId: operation.id }, operation };
}

export function createTable(input: NewTable & { operationId?: string }) {
  const payload: Record<string, unknown> = {
    module: input.module,
    title: input.title,
  };
  if (input.summary) payload.summary = input.summary;
  if (input.visibility === "unlisted") payload.visibility = input.visibility;
  if (input.ruleSet !== undefined) payload.ruleSet = input.ruleSet;
  if (input.allowMulticlass !== undefined) payload.allowMulticlass = input.allowMulticlass;
  if (input.diceBotId) payload.diceBotId = input.diceBotId;
  if (input.scenarioReleaseId) payload.scenarioReleaseId = input.scenarioReleaseId;
  if (input.password) payload.password = input.password;
  if (input.operationId) payload.operationId = input.operationId;
  return post<GenericTable>("/tables", payload);
}

export function joinTable(
  tableId: string,
  input: { password?: string; sheetId?: string; admission?: string } = {},
) {
  const payload: Record<string, unknown> = {};
  if (input.admission) payload.admission = input.admission;
  if (input.password) payload.password = input.password;
  if (input.sheetId) payload.sheetId = input.sheetId;
  return post<GenericTable>(`/tables/${encodeURIComponent(tableId)}/join`, payload);
}

export function leaveTable(tableId: string) {
  return post<GenericTable>(`/tables/${encodeURIComponent(tableId)}/leave`, {});
}

export function startTable(tableId: string) {
  return post<GenericTable>(`/tables/${encodeURIComponent(tableId)}/start`, {});
}

export function endTable(tableId: string) {
  return post<GenericTable>(`/tables/${encodeURIComponent(tableId)}/end`, {});
}

/** One channel of a table's history: the whole table's, a scene's, a faction's. Everything without. */
type ChannelOptions = { channel?: "table" } & ChannelTo;
function historyQuery(options: { before?: string; limit?: number } & ChannelOptions) {
  const qs = new URLSearchParams();
  if (options.before) qs.set("before", options.before);
  if (options.limit) qs.set("limit", String(options.limit));
  if (options.channel) qs.set("channel", options.channel);
  if (options.scene) qs.set("scene", options.scene);
  if (options.faction) qs.set("faction", options.faction);
  const suffix = qs.toString();
  return suffix ? `?${suffix}` : "";
}

export function getTableChannels(tableId: string, onScope?: (scope: string | null) => void) {
  return api<TableChannels>(`/tables/${encodeURIComponent(tableId)}/channels`, {}, (headers) => {
    onScope?.(headers.get("X-Channel-Scope"));
  });
}

export function listTableMessages(
  tableId: string,
  options: { before?: string; limit?: number } & ChannelOptions = {},
) {
  return api<TableMessagePage>(
    `/tables/${encodeURIComponent(tableId)}/messages${historyQuery(options)}`,
  );
}

export function postTableMessage(
  tableId: string,
  {
    text,
    operationId,
    ...to
  }: { text: string; operationId?: string; botPrivate?: boolean } & ChannelTo,
) {
  const payload: Record<string, unknown> = { text, ...to };
  if (operationId) payload.operationId = operationId;
  return post<TableMessage>(`/tables/${encodeURIComponent(tableId)}/messages`, payload);
}

export function listTableRolls(
  tableId: string,
  options: { before?: string; limit?: number } & ChannelOptions = {},
) {
  return api<DiceRollPage>(`/tables/${encodeURIComponent(tableId)}/rolls${historyQuery(options)}`);
}

/** Free dice roll: never auto-retried; platform returns faces/total without interpreting rules. */
export function rollFreeDice({
  purpose,
  ...input
}: {
  tableId: string;
  expression: string;
  purpose?: string;
  visibility: DiceVisibility;
} & ChannelTo) {
  return post<DiceRoll>("/dice/rolls", { ...input, ...(purpose ? { purpose } : {}) });
}

export function listTableSheets(tableId: string) {
  return api<Sheet[]>(`/tables/${encodeURIComponent(tableId)}/sheets`);
}

/** A host seats one of their own sheets (a `hostSeat` kind) at the table as an NPC. */
export function seatTableNpc(tableId: string, sheetId: string) {
  return post<GenericTable>(`/tables/${encodeURIComponent(tableId)}/sheets`, { sheetId });
}

/** A host takes an NPC off the table; the sheet stays its owner's. */
export function unseatTableNpc(tableId: string, sheetId: string) {
  return del<GenericTable>(
    `/tables/${encodeURIComponent(tableId)}/sheets/${encodeURIComponent(sheetId)}`,
  );
}

export function listSheets(moduleId?: string) {
  const suffix = moduleId ? `?module=${encodeURIComponent(moduleId)}` : "";
  return api<Sheet[]>(`/sheets${suffix}`);
}

export function createSheet(input: {
  module: string;
  kind: string;
  name: string;
  values?: Record<string, unknown>;
  operationId?: string;
}) {
  const payload: Record<string, unknown> = {
    module: input.module,
    kind: input.kind,
    name: input.name,
  };
  if (input.values) payload.values = input.values;
  if (input.operationId) payload.operationId = input.operationId;
  return post<Sheet>("/sheets", payload);
}

export function getSheet(sheetId: string) {
  return api<Sheet>(`/sheets/${encodeURIComponent(sheetId)}`);
}

export function patchSheet(
  sheetId: string,
  input: { name?: string; values?: Record<string, unknown>; version?: number },
) {
  const payload: Record<string, unknown> = {};
  if (input.name !== undefined) payload.name = input.name;
  if (input.values !== undefined) payload.values = input.values;
  if (input.version !== undefined) payload.version = input.version;
  return patch<Sheet>(`/sheets/${encodeURIComponent(sheetId)}`, payload);
}

/** Sheet action: never auto-retried because it may roll dice or mutate state. */
export function runSheetAction(
  sheetId: string,
  actionId: string,
  input: { tableId: string; item?: string; params?: Record<string, unknown> } & ChannelTo,
) {
  return post<SheetActionResult>(
    `/sheets/${encodeURIComponent(sheetId)}/actions/${encodeURIComponent(actionId)}`,
    input,
  );
}

export function listGrants() {
  return api<HostGrant[]>("/grants");
}

export function createGrant(input: {
  userId: string;
  module: string;
  tableId?: string | null;
  expiresAt?: string;
  operationId?: string;
}) {
  const payload: Record<string, unknown> = {
    userId: input.userId,
    module: input.module,
    tableId: input.tableId ?? null,
  };
  if (input.expiresAt) payload.expiresAt = input.expiresAt;
  if (input.operationId) payload.operationId = input.operationId;
  return post<HostGrant>("/grants", payload);
}

export function revokeGrant(grantId: string) {
  return del<HostGrant>(`/grants/${encodeURIComponent(grantId)}`);
}

export function listContacts() {
  return api<Contact[]>("/mail/contacts");
}

export function downloadOfflineSnapshot(moduleId: string) {
  const stamp = new Date().toISOString().slice(0, 10);
  return download(
    `/offline/snapshot?module=${encodeURIComponent(moduleId)}`,
    `agencyos-${moduleId}-snapshot-${stamp}.json`,
  );
}
