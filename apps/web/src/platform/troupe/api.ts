import { api, del, download, patch, post, put } from "../../api";
import type { ChannelTo } from "../scene-chat/channels";
import type { DiceRoll, DiceVisibility } from "../types";
import type {
  BackgroundMode,
  CustomTableSheet,
  CustomWidget,
  OwnedBookshelfSheet,
  SavedSheetTemplate,
  SheetStyle,
  TableSheetTemplate,
  TroupeOverview,
} from "./types";

export const getTroupeOverview = () => api<TroupeOverview>("/dice-chat/overview");

export const listMyCustomSheets = () => api<OwnedBookshelfSheet[]>("/dice-chat/my-sheets");

export const listSavedTemplates = () => api<SavedSheetTemplate[]>("/dice-chat/templates");

export const createSavedTemplate = (body: {
  name: string;
  description: string;
  sheetStyle?: SheetStyle;
  backgroundImage?: string | null;
  backgroundMode?: BackgroundMode;
  widgetBgColor?: string | null;
  widgetOpacity?: number;
  widgets: CustomWidget[];
}) => post<SavedSheetTemplate>("/dice-chat/templates", body);

export const updateSavedTemplate = (
  id: string,
  body: {
    name?: string;
    description?: string;
    sheetStyle?: SheetStyle;
    backgroundImage?: string | null;
    backgroundMode?: BackgroundMode;
    widgetBgColor?: string | null;
    widgetOpacity?: number;
    widgets?: CustomWidget[];
  },
) => patch<SavedSheetTemplate>(`/dice-chat/templates/${encodeURIComponent(id)}`, body);

export const deleteSavedTemplate = (id: string) =>
  del<{ deleted: boolean; id: string }>(`/dice-chat/templates/${encodeURIComponent(id)}`);

export const getTableSheetTemplate = (tableId: string) =>
  api<TableSheetTemplate | null>(`/dice-chat/tables/${encodeURIComponent(tableId)}/template`);

export const saveTableSheetTemplate = (
  tableId: string,
  body: {
    name: string;
    description: string;
    sheetStyle?: SheetStyle;
    backgroundImage?: string | null;
    backgroundMode?: BackgroundMode;
    widgetBgColor?: string | null;
    widgetOpacity?: number;
    widgets: CustomWidget[];
    sourceTemplateId?: string | null;
  },
) => put<TableSheetTemplate>(`/dice-chat/tables/${encodeURIComponent(tableId)}/template`, body);

export const listTableCustomSheets = (tableId: string) =>
  api<CustomTableSheet[]>(`/dice-chat/tables/${encodeURIComponent(tableId)}/custom-sheets`);

export const saveTableCustomSheet = (
  tableId: string,
  ownerId: string,
  body: { characterName?: string; values: Record<string, unknown> },
) =>
  put<CustomTableSheet>(
    `/dice-chat/tables/${encodeURIComponent(tableId)}/custom-sheets/${encodeURIComponent(ownerId)}`,
    body,
  );

export const rollCustomSheetWidget = (
  tableId: string,
  ownerId: string,
  body: { widgetId: string; visibility?: DiceVisibility; scene?: string },
) =>
  post<DiceRoll>(
    `/dice-chat/tables/${encodeURIComponent(tableId)}/custom-sheets/${encodeURIComponent(ownerId)}/roll`,
    body,
  );

export type TableDiceSettings = {
  tableId: string;
  defaultDie: number;
  version?: number;
  updatedAt: string | null;
};

export type TableCommandResult = {
  defaultDie?: number;
  defaultDieChanged?: boolean;
  defaultDieVersion?: number;
  rolls?: DiceRoll[];
  reply?: string;
  sheetUpdated?: boolean;
};

export const getTableSettings = (tableId: string) =>
  api<TableDiceSettings>(`/dice-chat/tables/${encodeURIComponent(tableId)}/settings`);

export const saveTableSettings = (tableId: string, body: { defaultDie: number }) =>
  put<TableDiceSettings>(`/dice-chat/tables/${encodeURIComponent(tableId)}/settings`, body);

export type DiceBot = {
  mode: "standalone" | "onebot";
  id: string;
  name: string;
  description?: string;
  scope: "personal" | "global";
  ownerId: string;
  createdAt: string;
  lastSeenAt: string | null;
};
export type DiceConnectionPackage = {
  mode?: "standalone" | "onebot";
  format: "agencyos.dice-connection/v1";
  name: string;
  bridgeId: string;
  bridgeToken: string;
};
export const listDiceBots = () => api<DiceBot[]>("/dice-bridge/bots");
export const importDiceBot = (connection: DiceConnectionPackage, scope: "personal" | "global") =>
  post<DiceBot>("/dice-bridge/bots", { package: connection, scope });
export const revokeDiceBot = (botId: string) =>
  del<{ revoked: boolean }>(`/dice-bridge/bots/${encodeURIComponent(botId)}`);
export const getTableDiceBot = (tableId: string) =>
  api<{ bot: DiceBot | null }>(`/dice-bridge/tables/${encodeURIComponent(tableId)}/bot`);
export const setTableDiceBot = (tableId: string, botId: string | null) =>
  put<{ bot: DiceBot | null }>(`/dice-bridge/tables/${encodeURIComponent(tableId)}/bot`, { botId });
export type DiceSheetStatus = {
  state: "off" | "missing" | "pending" | "synced" | "unsupported" | "failed";
  count: number;
};
const diceSheetPath = (tableId: string) =>
  `/dice-bridge/tables/${encodeURIComponent(tableId)}/sheet`;
export const getDiceSheetStatus = (tableId: string) => api<DiceSheetStatus>(diceSheetPath(tableId));
export const requestDiceSheetSync = (tableId: string) =>
  post<{ pending: true }>(diceSheetPath(tableId), {});
export const updateDiceBot = (id: string, name: string, description: string) =>
  patch<DiceBot>(`/dice-bridge/bots/${encodeURIComponent(id)}`, { name, description });
export const downloadDiceConnector = () =>
  download("/dice-bridge/connector", "dice-bridge-connector.mjs");

export const runTableCommand = (
  tableId: string,
  command: string,
  options?: {
    builtin?: boolean;
    visibility?: "table" | "hosts" | "private";
    expression?: string;
    purpose?: string;
  } & ChannelTo,
) =>
  post<TableCommandResult>(`/dice-chat/tables/${encodeURIComponent(tableId)}/command`, {
    command,
    ...(options?.builtin ? { builtin: true } : {}),
    ...(options?.visibility ? { visibility: options.visibility } : {}),
    ...(options?.expression ? { expression: options.expression } : {}),
    ...(options?.purpose ? { purpose: options.purpose } : {}),
    ...(options?.scene ? { scene: options.scene } : {}),
    ...(options?.faction ? { faction: options.faction } : {}),
  });
