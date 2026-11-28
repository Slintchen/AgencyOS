// Field whitelists for views a module hands out, such as cards in an offline snapshot. A view
// lists every field it keeps, so a new stored field stays out until someone adds it here.
// Named objects and the values of user-defined dictionaries both need an explicit projection.
export interface Fields {
  [name: string]: Rule;
}

export type Rule = true | Fields | ((value: unknown) => unknown);

export const fields = (...names: string[]): Fields =>
  Object.fromEntries(names.map((name) => [name, true]));

export function project(value: unknown, rule: Rule): unknown {
  if (typeof rule === "function") return rule(value);
  if (Array.isArray(value)) return value.map((item) => project(item, rule));
  if (value === null || typeof value !== "object" || value instanceof Date) return value;
  if (rule === true) return undefined;

  return Object.fromEntries(
    Object.entries(rule)
      .filter(([key]) => Object.hasOwn(value, key))
      .map(([key, child]) => [key, project((value as Record<string, unknown>)[key], child)])
      .filter(([, item]) => item !== undefined),
  );
}

/** A user-defined dictionary: every key is kept, each value projected with `rule`. */
export function dictionary(rule: true | Fields) {
  return (value: unknown) => {
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value)
        .map(([key, item]) => [key, project(item, rule)])
        .filter(([, item]) => item !== undefined),
    );
  };
}
