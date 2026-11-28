// JSON Schema builders for response contracts. Modules declare their response schemas with
// these, and the platform composes them into the published OpenAPI document.
export type Schema = Record<string, any>;
export const str: Schema = { type: "string" },
  num: Schema = { type: "number" },
  int: Schema = { type: "integer" },
  bool: Schema = { type: "boolean" };
export const date: Schema = { type: "string", format: "date-time" },
  uuid: Schema = { type: "string", format: "uuid" };
/** A named schema: the platform's own, or one a module declares in its contract. */
export const ref = (n: string): Schema => ({ $ref: "#/components/schemas/" + n });
export const arr = (items: Schema): Schema => ({ type: "array", items });
export const obj = (properties: Record<string, Schema>, required: string[] = []): Schema => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: true,
});
export const nullable = (s: Schema): Schema => ({ anyOf: [s, { type: "null" }] });
export const en = (...values: string[]): Schema => ({ type: "string", enum: values });
