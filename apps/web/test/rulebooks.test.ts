import test from "node:test";
import assert from "node:assert/strict";
import {
  evictionOrder,
  formatBytes,
  looksLikePdf,
  markdownBytes,
  normalizeMarkdown,
  safeMarkdownUrl,
  staleEntries,
  titleFromFilename,
} from "../src/platform/rulebooks/helpers.ts";

test("rulebooks: a PDF is recognised by %PDF- in its first kilobyte, as the server checks", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  assert.equal(looksLikePdf(bytes("%PDF-1.7\n...")), true);
  assert.equal(looksLikePdf(bytes("\n\n%PDF-1.4")), true);
  assert.equal(looksLikePdf(bytes("PK\u0003\u0004 a zip")), false);
  assert.equal(looksLikePdf(bytes("x".repeat(1100) + "%PDF-1.4")), false);
  assert.equal(looksLikePdf(new Uint8Array(0)), false);
});

test("rulebooks: Markdown size counts UTF-8 bytes after line ends become \\n", () => {
  assert.equal(normalizeMarkdown("a\r\nb\rc\n"), "a\nb\nc\n");
  assert.equal(markdownBytes("规则\r\n"), 7);
  assert.equal(markdownBytes(""), 0);
});

test("rulebooks: Markdown links and images only reach the web, never script or the API", () => {
  assert.equal(safeMarkdownUrl("https://example.org/a", "href"), "https://example.org/a");
  assert.equal(safeMarkdownUrl("http://example.org/a", "href"), "http://example.org/a");
  assert.equal(safeMarkdownUrl("mailto:gm@example.org", "href"), "mailto:gm@example.org");
  assert.equal(safeMarkdownUrl("#第一章", "href"), "#第一章");
  assert.equal(safeMarkdownUrl("javascript:alert(1)", "href"), "");
  assert.equal(safeMarkdownUrl(" JavaScript:alert(1)", "href"), "");
  assert.equal(safeMarkdownUrl("/api/v1/auth/logout", "href"), "");
  assert.equal(safeMarkdownUrl("data:text/html,x", "href"), "");
  assert.equal(
    safeMarkdownUrl("https://img.example.org/a.png", "src"),
    "https://img.example.org/a.png",
  );
  assert.equal(safeMarkdownUrl("http://img.example.org/a.png", "src"), "");
  assert.equal(safeMarkdownUrl("data:image/png;base64,AAAA", "src"), "");
  assert.equal(safeMarkdownUrl("/api/v1/media/x", "src"), "");
});

test("rulebooks: titles from file names and sizes for people", () => {
  assert.equal(titleFromFilename("核心规则书.PDF"), "核心规则书");
  assert.equal(titleFromFilename("  a.pdf "), "a");
  assert.equal(titleFromFilename("x".repeat(100) + ".pdf").length, 80);
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(50 * 1024 * 1024), "50.0 MB");
});

test("rulebooks: the cache drops copies the list no longer names at the same hash", () => {
  const entries = [
    { bookId: "a", sha256: "1" },
    { bookId: "b", sha256: "2" },
    { bookId: "c", sha256: "3" },
  ];
  const books = [
    { id: "a", sha256: "1" },
    { id: "b", sha256: "9" },
  ];
  assert.deepEqual(staleEntries(entries, books), ["b", "c"]);
});

test("rulebooks: the cache evicts the least recently read books first", () => {
  const entries = [
    { bookId: "old", sha256: "", size: 300, usedAt: 1 },
    { bookId: "new", sha256: "", size: 300, usedAt: 3 },
    { bookId: "mid", sha256: "", size: 300, usedAt: 2 },
  ];
  assert.deepEqual(evictionOrder(entries, 1000), []);
  assert.deepEqual(evictionOrder(entries, 600), ["old"]);
  assert.deepEqual(evictionOrder(entries, 100), ["old", "mid", "new"]);
});
