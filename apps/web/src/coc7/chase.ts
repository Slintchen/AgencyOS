export type ChaseOption = {
  key: string;
  name: string;
  version: number;
  mov?: number;
  dex?: number;
  con?: number;
  drive?: number;
  ride?: number;
  pilot?: number;
  hp?: number;
  weapons: {
    slot: number;
    name: string;
    capacity: number;
    rounds: number;
    reserve: number;
    jammed: boolean;
  }[];
};
export type ChaseNode = { at: number; kind: "barrier" | "hazard"; label: string };
export type ChaseMode = "guided" | "narrative";
export type ChaseInput = {
  id: string;
  side: "escape" | "pursue";
  label: string;
  kind: "foot" | "vehicle" | "mount";
  driver: string;
  passengers: string[];
  position: number;
  mov: number;
  dex: number;
  skill: "con" | "drive" | "ride" | "pilot";
  speed?: number;
  actions?: number;
};
type Route = { finish: number; nodes: ChaseNode[] };
export type ChaseStart = Route & { operationId: string; mode: ChaseMode; units: ChaseInput[] };
export type ChasePerson = { key: string; name: string; mine: boolean; used: boolean };
export type ChaseUnit = Omit<ChaseInput, "driver" | "passengers"> & {
  driver: ChasePerson;
  passengers: ChasePerson[];
  speed: number;
  actions: number;
  max: number;
  roll?: number;
  level?: string;
};
export type ChasePending = {
  id: string;
  unitId: string;
  actor: string;
  kind: "shoot" | "navigate" | "ram" | "intercept";
  target?: string;
  note?: string;
};
export type ChaseView = Route & {
  id: string;
  version: number;
  status: "active" | "ended" | "combat";
  mode: ChaseMode;
  units: ChaseUnit[];
  round: number;
  order: string[];
  current?: string;
  log: string[];
  pending: ChasePending[];
};
export type ChaseAction =
  | { action: "speed"; unitId: string }
  | { action: "move"; unitId: string; steps: number; bypass?: boolean }
  | ({ action: "propose" } & Omit<ChasePending, "id">)
  | { action: "resolve"; pendingId: string; accept: boolean; note?: string }
  | {
      action: "effect";
      actor: string;
      actorVersion: number;
      damage: number;
      slot?: number;
      shots?: number;
    }
  | {
      action: "adjust";
      unitId: string;
      position?: number;
      speed?: number;
      actions?: number;
      dex?: number;
    }
  | { action: "add"; unit: ChaseInput }
  | { action: "remove"; unitId: string }
  | ({ action: "route" } & Route)
  | { action: "mode"; mode: ChaseMode }
  | { action: "next" }
  | { action: "round" }
  | { action: "end" };
export type ChaseCommand = ChaseAction & { operationId: string; chaseId: string; version: number };
