/** The size of the chat box on the map, in CSS pixels. Its styles show less where the map is small. */
export type ChatSize = { width: number; height: number };
/** What the box is pulled by. Its lower right corner stays in the corner of the map. */
export type ChatEdge = "left" | "top" | "corner";

export const usualSize: ChatSize = { width: 390, height: 236 };
const least: ChatSize = { width: 260, height: 140 };
const most: ChatSize = { width: 2 * usualSize.width, height: 3 * usualSize.height };

const within = (low: number, n: number, high: number) =>
  Math.round(Math.min(high, Math.max(low, n)));

/**
 * `size` after `edge` was pulled to where the box would be `to`. The left edge leaves the height as
 * it is, the top edge the width.
 */
export const pulled = (size: ChatSize, edge: ChatEdge, to: ChatSize): ChatSize => ({
  width: edge === "top" ? size.width : within(least.width, to.width, most.width),
  height: edge === "left" ? size.height : within(least.height, to.height, most.height),
});

const key = "agencyos:map-chat-size";
/** The size it was left at in this browser. */
export function readSize(): ChatSize {
  try {
    const { width, height } = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (Number.isFinite(width) && Number.isFinite(height))
      return pulled(usualSize, "corner", { width, height });
  } catch {
    // Private browsing, or something that is no size.
  }
  return usualSize;
}
export function keepSize(size: ChatSize) {
  try {
    localStorage.setItem(key, JSON.stringify(size));
  } catch {
    /* Private browsing. */
  }
}
