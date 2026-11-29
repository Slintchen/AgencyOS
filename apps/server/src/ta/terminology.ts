import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export type Term = {
  id: string;
  label: string;
  aliases: string[];
  sourceIds: string[];
  note?: string;
};
type CatalogItem = {
  id: string;
  zh: string;
  abilities?: CatalogItem[];
  template?: Record<string, unknown>;
};
type DisplayCatalog = {
  qualities: CatalogItem[];
  anomalies: CatalogItem[];
  realities: CatalogItem[];
  competencies: CatalogItem[];
};

/** A display vocabulary. Stable IDs, raw source text and saved history are never rewritten. */
export async function createTerminology() {
  const file = fileURLToPath(
    new URL("../../../../knowledge-base/data/terminology.json", import.meta.url),
  );
  const data = JSON.parse(await readFile(file, "utf8")) as {
    source: { title: string; url: string };
    terms: Term[];
  };
  const byId = new Map(data.terms.map((term) => [term.id, term]));
  const exact = new Map<string, string>();
  for (const term of data.terms) {
    exact.set(term.label, term.label);
    for (const alias of term.aliases) if (!exact.has(alias)) exact.set(alias, term.label);
  }
  // Short names (成长、眼睛、低语…) are ordinary words too. Only replace them when
  // the entire field is a label; doing a global substring replacement changes meaning.
  const proseAliases = data.terms
    .flatMap((term) =>
      term.aliases
        .filter(
          (alias) =>
            /[\u3400-\u9fff]/.test(alias) &&
            alias.length >= 4 &&
            alias !== term.label &&
            !alias.includes(term.label) &&
            !term.label.includes(alias),
        )
        .map((alias) => ({ alias, label: term.label })),
    )
    .sort((a, b) => b.alias.length - a.alias.length);
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const prosePattern = proseAliases.length
    ? new RegExp(proseAliases.map((item) => escape(item.alias)).join("|"), "g")
    : null;
  const proseLabels = new Map(proseAliases.map((item) => [item.alias, item.label]));
  const label = (id: string, fallback = "") => byId.get(id)?.label ?? fallback;
  const translateKnownText = (text: string) =>
    exact.get(text) ??
    (prosePattern ? text.replace(prosePattern, (match) => proseLabels.get(match) ?? match) : text);
  function applyCatalog<T extends DisplayCatalog>(catalog: T): T {
    for (const [collection, prefix] of [
      ["qualities", "quality"],
      ["anomalies", "anomaly"],
      ["realities", "reality"],
      ["competencies", "competency"],
    ] as const) {
      for (const item of catalog[collection]) {
        item.zh = label(`${prefix}.${item.id}`, item.zh);
        for (const ability of item.abilities ?? []) {
          ability.zh = label(`ability.${ability.id}`, ability.zh);
          if (ability.template) {
            for (const key of [
              "name",
              "trigger",
              "onSuccess",
              "onFailure",
              "extraCondition",
              "extraEffect",
              "question",
            ]) {
              const value = ability.template[key];
              if (typeof value === "string")
                ability.template[key] = key === "name" ? ability.zh : translateKnownText(value);
            }
          }
        }
      }
    }
    return catalog;
  }
  return { source: data.source, terms: data.terms, label, translateKnownText, applyCatalog };
}
