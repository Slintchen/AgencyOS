// Text layout and ids for the clue board.

/** A random UUID (v4), also where `crypto.randomUUID` is missing (plain-http pages). */
export function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
    return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

let context: CanvasRenderingContext2D | null | undefined;
const measure = (font: string) => {
  if (context === undefined)
    context =
      typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (!context) return (s: string) => s.length * parseFloat(font.replace(/^\D*/, "")) * 0.6;
  context.font = font;
  const ctx = context;
  return (s: string) => ctx.measureText(s).width;
};

const wrapped = new Map<string, string[]>();

/**
 * Lines of `text` at most `width` wide in `font`: its own line breaks kept, long lines broken at
 * spaces where there are some and between characters otherwise (Chinese has no spaces).
 */
export function wrapText(text: string, width: number, font: string): string[] {
  const key = `${font}|${width}|${text}`;
  const cached = wrapped.get(key);
  if (cached) return cached;
  const widthOf = measure(font);
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const found of paragraph.match(/[^\s　-鿿＀-￯]+\s*|\s+|[\s\S]/g) ?? [""]) {
      let token = found;
      if (line !== "" && widthOf(line + token) > width) {
        lines.push(line.trimEnd());
        line = "";
        token = token.trimStart();
      }
      if (line === "" && widthOf(token) > width) {
        // A word wider than a whole line: break it between characters, wherever it falls.
        for (const ch of token) {
          if (line !== "" && widthOf(line + ch) > width) {
            lines.push(line);
            line = "";
          }
          line += ch;
        }
      } else line += token;
    }
    lines.push(line.trimEnd());
  }
  if (wrapped.size > 2000) wrapped.clear();
  wrapped.set(key, lines);
  return lines;
}
