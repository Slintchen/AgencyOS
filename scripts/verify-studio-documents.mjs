// Optional STU-07 regression: run from the repository root with a built Web app
// and Python Playwright. No API, credentials, database or running preview required.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { preview } from "vite";

const root = resolve("apps/web");
const host = "127.0.0.1";
const port = 5317;
const origin = `http://${host}:${port}`;
const runtime = resolve(".runtime");
await mkdir(runtime, { recursive: true });
const output = await mkdtemp(join(runtime, "studio-documents-"));
console.log(`Studio documents: ${output}`);

async function run(python, script, ...args) {
  const child = spawn(python, [join(import.meta.dirname, script), ...args, output], {
    stdio: "inherit",
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  assert.equal(code, 0, `${script} failed`);
}

// Parse the downloaded file through the same Markdown dialect as Studio, including
// GFM autolinks. Inspect the AST before React can discard raw HTML or unsafe URLs.
function readMarkdown(source) {
  let text = "";
  function inspect(node) {
    assert.ok(
      !["link", "image", "linkReference", "imageReference", "html", "definition"].includes(
        node.type,
      ),
      `Active content in Markdown: ${node.type}`,
    );
    if (node.value) text += node.value;
    node.children?.forEach(inspect);
  }
  renderToStaticMarkup(
    createElement(Markdown, { remarkPlugins: [remarkGfm, () => inspect] }, source),
  );
  // The serializer inserts zero-width breaks to neutralize bare GFM URLs.
  return text.replaceAll("\u200b", "");
}

const compact = (s) => s.replace(/\s+/gu, "");
async function checkPdf(name, { text, forbidden, long }) {
  const data = new Uint8Array(await readFile(join(output, `${name}.pdf`)));
  const task = getDocument({ data, useSystemFonts: true });
  try {
    const pdf = await task.promise;
    const metadata = await pdf.getMetadata();
    const hidden = JSON.stringify([
      metadata.info,
      metadata.metadata?.getRaw(),
      await pdf.getOutline(),
    ]);
    assert.ok(!forbidden.some((token) => compact(hidden).includes(token)), `${name}: PDF metadata`);
    assert.equal(await pdf.getAttachments(), null);
    assert.equal(await pdf.getJSActions(), null);
    let body = "";
    for (let i = 1; i <= pdf.numPages; ++i) {
      const page = await pdf.getPage(i);
      const { width, height } = page.getViewport({ scale: 1 });
      if (text) assert.ok(Math.abs(width - 595) < 2 && Math.abs(height - 842) < 2, "Expected A4");
      assert.deepEqual(await page.getAnnotations(), [], `${name}: PDF annotation`);
      const content = await page.getTextContent();
      const pageText = compact(content.items.map((item) => item.str).join(""));
      if (text) assert.ok(pageText, `${name}: empty page ${i}`);
      body += pageText;
    }
    if (long) assert.ok(pdf.numPages > 1, `${name}: expected multiple pages`);
    assert.equal(body, compact(text ?? ""), `${name}: PDF text differs from preview`);
    assert.ok(!forbidden.some((token) => body.includes(token)), `${name}: private PDF content`);
    console.log(`PASS ${name}: ${pdf.numPages} PDF page(s), ${body.length} non-space characters`);
  } finally {
    await task.destroy();
  }
}

const web = await preview({ configFile: false, root, preview: { host, port, strictPort: true } });
try {
  await run(process.env.PYTHON || "python", "studio-documents-browser.py", origin);
} finally {
  await web.close();
}
const cases = JSON.parse(await readFile(join(output, "checks.json"), "utf8"));
for (const [name, check] of Object.entries(cases)) {
  if (check.text) {
    const source = await readFile(join(output, `${name}.md`), "utf8");
    assert.equal(compact(readMarkdown(source)), compact(check.text), `${name}: Markdown text`);
  }
  await checkPdf(name, check);
}
// Optional independent consumers; keep extra Python packages out of the browser run.
if (process.env.STUDIO_OFFICE_PYTHON)
  await run(process.env.STUDIO_OFFICE_PYTHON, "studio-documents-office.py");
