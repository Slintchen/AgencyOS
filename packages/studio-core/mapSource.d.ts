/** The checked, JSON-only part of a map that the manuscript UI needs to inspect.
 * Scene editing and image decoding belong to the tactical editor, not a book reader. */
export interface MapSource {
  format: "agencyos.map.v1";
  active: string;
  scenes: { id: string; scene: { name: string } }[];
  sheets: unknown[];
  images: Record<string, string>;
  book?: { events: unknown[]; variables: unknown[]; utcOffsetMinutes: number };
}
export function assertMapSource(value: unknown, portable?: boolean): asserts value is MapSource;
