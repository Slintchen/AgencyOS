// Compose the shared and module-specific validators for the OpenAPI generator.
import { loginSchema, registerSchema } from "./platform/accounts.js";
import { cocRequestSchemas } from "./coc7/request-schemas.js";
import { triangleRequestSchemas } from "./triangle-request-schemas.js";
import { diceRequestSchemas } from "./platform/dice/index.js";
import { grantRequestSchemas } from "./platform/grants.js";

export const requestSchemas = {
  "POST /auth/register": registerSchema,
  "POST /auth/login": loginSchema,
  ...diceRequestSchemas,
  ...grantRequestSchemas,
  ...triangleRequestSchemas,
  ...cocRequestSchemas,
};
