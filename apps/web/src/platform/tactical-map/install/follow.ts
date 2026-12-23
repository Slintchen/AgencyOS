import type { LiveScene } from "../live";

// Only compare pawns in the two authorized projections. The destination of a piece which
// disappeared into fog or another player's scene must never be guessed from a script.
export function transferDestination(previous: LiveScene, scenes: LiveScene[], host: boolean) {
  const party = new Set(
    previous.pawns.filter((p) => (host ? p.owner : p.controls)).map((p) => p.id),
  );
  return scenes.find(
    (scene) => scene.id !== previous.id && scene.pawns.some((pawn) => party.has(pawn.id)),
  )?.id;
}
