import { api, del, download, patch, post } from "../api";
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

export function listTables(moduleId: string, status?: GenericTableStatus) {
  const qs = new URLSearchParams({ module: moduleId });
  if (status) qs.set("status", status);
  return api<GenericTable[]>(`/tables?${qs.toString()}`);
}

export function getTable(tableId: string) {
  return api<GenericTable>(`/tables/${encodeURIComponent(tableId)}`);
}

export function createTable(input: {
  module: string;
  title: string;
  summary?: string;
  password?: string;
  operationId?: string;
}) {
  const payload: Record<string, unknown> = {
    module: input.module,
    title: input.title,
  };
  if (input.summary) payload.summary = input.summary;
  if (input.password) payload.password = input.password;
  if (input.operationId) payload.operationId = input.operationId;
  return post<GenericTable>("/tables", payload);
}

export function joinTable(tableId: string, input: { password?: string; sheetId?: string } = {}) {
  const payload: Record<string, unknown> = {};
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

/** One channel of a table's history: the whole table's, or one scene's. Everything without. */
type ChannelOptions = { channel?: "table"; scene?: string };
function historyQuery(options: { before?: string; limit?: number } & ChannelOptions) {
  const qs = new URLSearchParams();
  if (options.before) qs.set("before", options.before);
  if (options.limit) qs.set("limit", String(options.limit));
  if (options.channel) qs.set("channel", options.channel);
  if (options.scene) qs.set("scene", options.scene);
  const suffix = qs.toString();
  return suffix ? `?${suffix}` : "";
}

export function getTableChannels(tableId: string) {
  return api<TableChannels>(`/tables/${encodeURIComponent(tableId)}/channels`);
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
  input: { text: string; operationId?: string; scene?: string },
) {
  const payload: Record<string, unknown> = { text: input.text };
  if (input.scene) payload.scene = input.scene;
  if (input.operationId) payload.operationId = input.operationId;
  return post<TableMessage>(`/tables/${encodeURIComponent(tableId)}/messages`, payload);
}

export function listTableRolls(
  tableId: string,
  options: { before?: string; limit?: number } & ChannelOptions = {},
) {
  return api<DiceRollPage>(`/tables/${encodeURIComponent(tableId)}/rolls${historyQuery(options)}`);
}

/** Free dice roll: never auto-retried; platform returns faces/total without interpreting rules. */
export function rollFreeDice(input: {
  tableId: string;
  expression: string;
  purpose?: string;
  visibility: DiceVisibility;
  scene?: string;
}) {
  const payload: Record<string, unknown> = {
    tableId: input.tableId,
    expression: input.expression,
    visibility: input.visibility,
  };
  if (input.purpose) payload.purpose = input.purpose;
  if (input.scene) payload.scene = input.scene;
  return post<DiceRoll>("/dice/rolls", payload);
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
  input: { tableId: string; item?: string; params?: Record<string, unknown>; scene?: string },
) {
  const payload: Record<string, unknown> = { tableId: input.tableId };
  if (input.item !== undefined) payload.item = input.item;
  if (input.params !== undefined) payload.params = input.params;
  if (input.scene) payload.scene = input.scene;
  return post<SheetActionResult>(
    `/sheets/${encodeURIComponent(sheetId)}/actions/${encodeURIComponent(actionId)}`,
    payload,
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
