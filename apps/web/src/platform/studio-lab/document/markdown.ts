import type { ProjectDocument } from "../../../../../../packages/studio-core/projectDocument.js";

// Only the publisher supplies Markdown syntax. Escape even text that already
// looks like an entity, a source block marker or an indented code fence.
function literal(line: string): string {
  return (
    line
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/[\\`*[\]#!|~$]|(?<![a-z\d])_|_(?![a-z\d])|^[-+=]/gi, "\\$&")
      .replace(/^(\d{1,9})([.)])/, "$1\\$2")
      .replace(/^[ \t]+/, (indent) => indent.replace(/ /g, "&#160;").replace(/\t/g, "&#9;"))
      // GFM also linkifies *after* resolving escapes. Break URL and mail
      // boundaries with a zero-width space, not a backslash on ':' or '@'.
      .replace(/(?:https?|ftp)(?=:\/\/)|www(?=\.)|(?=@)/gi, (prefix) => prefix + "&#8203;")
  );
}

function heading(value: string) {
  return literal(value.replace(/[\r\n\t\u2028\u2029]+/gu, " ").trim());
}

export function documentMarkdown(doc: ProjectDocument): string {
  const sections = ["# " + heading(doc.title)];
  if (doc.warning) sections.push(`> **${heading(doc.warning)}**`);
  for (const block of doc.blocks) {
    sections.push("#".repeat(block.level) + " " + heading(block.title));
    for (const paragraph of block.paragraphs) {
      sections.push(
        paragraph
          .split(/\r\n?|[\n\u2028\u2029]/u)
          .map(literal)
          .join("  \n"),
      );
    }
  }
  return sections.join("\n\n") + "\n";
}
