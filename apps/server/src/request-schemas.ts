import { scenarioRequests } from "./platform/scenario-studio.js";
import { bridgeRequests } from "./platform/dice-bridge.js";
// Request body validators for the contract generator: the platform's own and each module's.
import { shelfRequests } from "./platform/bookshelf.js";
import { adminRequests } from "./platform/admin-contract.js";
import { registrationCodeRequest } from "./platform/registration-contract.js";
import type { ZodType } from "zod";
import {
  loginSchema,
  passwordChangeSchema,
  profilePatchSchema,
  registerSchema,
} from "./platform/accounts.js";
import { diceRequestSchemas } from "./platform/dice/index.js";
import { grantRequestSchemas } from "./platform/grants.js";
import { genericTableRequestSchemas } from "./platform/generic-tables.js";
import { tableChatRequestSchemas } from "./platform/table-chat.js";
import { tableRulebookRequestSchemas } from "./platform/table-rulebooks.js";
import { tokenLibraryRequestSchemas } from "./platform/token-library.js";
import { tacticalRequest } from "./platform/tactical-model.js";
import { tacticalSetupRequest } from "./platform/tactical-setup.js";
import { chapterMapRequest } from "./platform/chapter-maps.js";
import {
  tacticalEventControlRequest,
  tacticalEventDefinitionRequest,
  tacticalEventPreviewRequest,
  tacticalEventTriggerRequest,
  tacticalVariableDefinitionRequest,
} from "./platform/tactical-events.js";
import { tableBoardRequestSchemas } from "./platform/table-board.js";
import { musicBindingSchema, musicCommandSchema } from "./platform/music/contract.js";
import { sheetRequestSchemas } from "./platform/sheets.js";
import { bundledModules } from "./modules.js";
import type { ModuleContract } from "./sdk/index.js";

const platformRequestSchemas: Record<string, ZodType> = {
  "POST /auth/register/code": registrationCodeRequest,
  "POST /auth/register": registerSchema,
  "POST /auth/login": loginSchema,
  "PATCH /auth/me": profilePatchSchema,
  "POST /auth/password": passwordChangeSchema,
  ...adminRequests,
  ...shelfRequests,
  ...bridgeRequests,
  ...scenarioRequests,
  ...diceRequestSchemas,
  ...grantRequestSchemas,
  ...genericTableRequestSchemas,
  ...tableChatRequestSchemas,
  ...tableRulebookRequestSchemas,
  ...tokenLibraryRequestSchemas,
  ...tableBoardRequestSchemas,
  "PATCH /tables/{id}/music": musicCommandSchema,
  "PATCH /tables/{id}/music/binding": musicBindingSchema,
  "POST /tables/{id}/tactical": tacticalRequest,
  "PUT /tables/{id}/tactical-setup": tacticalSetupRequest,
  "POST /tables/{id}/chapter-maps": chapterMapRequest,
  "PUT /tables/{id}/tactical-events": tacticalEventDefinitionRequest,
  "PUT /tables/{id}/tactical-variables": tacticalVariableDefinitionRequest,
  "POST /tables/{id}/tactical-events/preview": tacticalEventPreviewRequest,
  "POST /tables/{id}/tactical-events/{eventId}/trigger": tacticalEventTriggerRequest,
  "POST /tables/{id}/tactical-events/{eventId}/control": tacticalEventControlRequest,
  ...sheetRequestSchemas,
};

/** The platform's validators and those the given module contracts declare. */
export function requestSchemasOf(contracts: readonly ModuleContract[]): Record<string, ZodType> {
  const schemas = { ...platformRequestSchemas };
  for (const contract of contracts)
    for (const [key, schema] of Object.entries(contract.requestSchemas ?? {})) {
      if (Object.hasOwn(schemas, key)) throw new Error("Request schema declared twice: " + key);
      schemas[key] = schema;
    }
  return schemas;
}

export const requestSchemas = requestSchemasOf(
  await Promise.all(bundledModules.map(async (m) => (await m.contract?.()) ?? {})),
);
