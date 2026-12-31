import { useEffect, useState } from "react";
import { ChevronRight, ContactRound } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../Auth";
import { api, isCurrentSession } from "../api";
import type { Card } from "../coc7/types";
import type { ResolvedModuleEntry } from "../module-ui/registry";
import { usePlatform } from "../platform/PlatformProvider";
import { isCustomTroupeModule, type TroupeOverview } from "../platform/troupe/types";
import type { RulesModule, Sheet } from "../platform/types";

type ModuleCard = { mod: RulesModule; entry: ResolvedModuleEntry | null };
type Character = { name: string; to: string };

function characterShelf({ mod, entry }: ModuleCard, sheets: boolean) {
  if (mod.id === "coc7") return "/coc/characters?scope=mine";
  if (entry?.kind === "generic-tables" && (isCustomTroupeModule(mod) || sheets))
    return entry.sheetsTo;
  if (entry?.kind === "generic-sheets" && sheets) return entry.to;
  // TA cards belong to a branch; GET /ta/characters/me may create one.
  return null;
}

// Read one module only. The server orders the user's own cards newest first.
async function latestCharacter(
  moduleId: string,
  userId: string,
  customTroupe: boolean,
  signal: AbortSignal,
): Promise<Character | null> {
  const init: RequestInit = { signal, cache: "no-store" };
  if (moduleId === "coc7") {
    const { items } = await api<{ items: Card[] }>(
      "/coc7/characters/page?scope=mine&limit=1",
      init,
    );
    const card = items.find((item) => item.ownerId === userId);
    return card
      ? { name: card.profile.name, to: `/coc/characters/${encodeURIComponent(card.id)}` }
      : null;
  }
  if (customTroupe) {
    const { recentSheets } = await api<TroupeOverview>("/dice-chat/overview", init);
    const sheet = recentSheets[0];
    return sheet
      ? { name: sheet.characterName, to: `/workspace/tables/${encodeURIComponent(sheet.tableId)}` }
      : null;
  }
  const sheets = await api<Sheet[]>(`/sheets?module=${encodeURIComponent(moduleId)}`, init);
  const card = sheets.find(
    (item) => item.module === moduleId && item.owner.id === userId && !item.snapshot,
  );
  return card ? { name: card.name, to: `/workspace/sheets/${encodeURIComponent(card.id)}` } : null;
}

export function HomeCharacters({
  cards,
  onVisit,
}: {
  cards: ModuleCard[];
  onVisit: (id: string) => void;
}) {
  const { user, sessionGen } = useAuth();
  const { hasCapability } = usePlatform();
  const sheets = hasCapability("sheets.v1");
  const source = cards.find((card) => characterShelf(card, sheets));
  const shelf = source && characterShelf(source, sheets);
  const mod = source?.mod;
  const moduleId = mod?.id;
  const customTroupe = isCustomTroupeModule(mod);
  const userId = user?.id;
  const supported = moduleId !== "coc7" || mod?.capabilities.includes("coc7.history-v1");
  const [result, setResult] = useState<{ id: string; card: Character | null; failed?: boolean }>();
  useEffect(() => {
    if (!supported || !userId || !moduleId) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && isCurrentSession(sessionGen);
    void latestCharacter(moduleId, userId, customTroupe, controller.signal).then(
      (card) => {
        if (current()) setResult({ id: moduleId, card });
      },
      () => {
        if (current()) setResult({ id: moduleId, card: null, failed: true });
      },
    );
    return () => controller.abort();
  }, [moduleId, sessionGen, supported, userId, customTroupe]);

  if (!moduleId || !shelf || !isCurrentSession(sessionGen)) return null;
  const latest = supported && result?.id === moduleId ? result : null;
  const card = latest?.card;
  return (
    <section className="mob-home-character" aria-label="最近角色">
      <Link to={card?.to ?? shelf} onClick={() => onVisit(moduleId)}>
        <ContactRound size={22} aria-hidden="true" />
        <div>
          <small>最近角色 · {mod.name || moduleId}</small>
          <strong>
            {card?.name || (latest && !latest.failed ? "暂无角色，查看角色卡" : "打开角色列表")}
          </strong>
        </div>
        <ChevronRight size={17} aria-hidden="true" />
      </Link>
    </section>
  );
}
