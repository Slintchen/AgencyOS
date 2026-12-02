import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { taApi } from "./api";

type Term = { id: string; label: string; aliases: string[]; sourceIds: string[] };
type Terminology = { source: { title: string; url: string }; terms: Term[] };
type Labels = {
  label: (value: string, prefix?: string) => string;
  byId: (id: string, fallback?: string) => string;
  source: Terminology["source"] | null;
};
const original: Labels = {
  label: (value) => value,
  byId: (id, fallback = id) => fallback,
  source: null,
};
const Context = createContext<Labels>(original);
let request: Promise<Terminology | null> | undefined;
const normalize = (value: string) => value.trim().toLocaleLowerCase();

// Fetch only the public terminology projection. Never import the full rule archive into the web bundle.
function readTerminology() {
  request ??= taApi<{ terminology?: Terminology }>("/catalog")
    .then((catalog) => {
      const value = catalog.terminology;
      return value && Array.isArray(value.terms) ? value : null;
    })
    .catch(() => null);
  return request;
}

export function TerminologyProvider({ children }: { children: ReactNode }) {
  const [terms, setTerms] = useState<Terminology | null>(null);
  useEffect(() => {
    let live = true;
    void readTerminology().then((value) => {
      if (live) setTerms(value);
    });
    return () => {
      live = false;
    };
  }, []);
  const labels = useMemo<Labels>(() => {
    if (!terms) return original;
    const byId = new Map(terms.terms.map((term) => [term.id, term.label]));
    const byAlias = new Map<string, Term[]>();
    for (const term of terms.terms) {
      for (const text of [term.label, ...term.aliases]) {
        const key = normalize(text);
        const matches = byAlias.get(key) ?? [];
        if (!matches.some((match) => match.id === term.id)) matches.push(term);
        byAlias.set(key, matches);
      }
    }
    return {
      label: (value, prefix) =>
        byAlias.get(normalize(value))?.find((term) => !prefix || term.id.startsWith(prefix))
          ?.label ?? value,
      byId: (id, fallback = id) => byId.get(id) ?? fallback,
      source: terms.source,
    };
  }, [terms]);
  return <Context.Provider value={labels}>{children}</Context.Provider>;
}

export const useTerminology = () => useContext(Context);
