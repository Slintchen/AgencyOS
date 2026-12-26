import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { ProjectDocument } from "../../../packages/studio-core/projectDocument.js";
import { documentMarkdown } from "../src/platform/studio-lab/document/markdown";

function render(source: string) {
  return renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm] }, source));
}

test("STU-07: Markdown keeps the document order, warning, paragraphs and hard line breaks", () => {
  const doc: ProjectDocument = {
    audience: "host",
    title: "主持稿 · 雾港",
    fileStem: "不应出现在正文",
    warning: "请勿分发给玩家。",
    blocks: [
      { level: 2, title: "第一幕", paragraphs: [] },
      { level: 3, title: "主持笔记", paragraphs: ["灯灭了。\n门开了。", "第二段 🗝️"] },
      { level: 2, title: "附录", paragraphs: ["时间线"] },
    ],
  };
  const before = structuredClone(doc);
  const md = documentMarkdown(doc);
  assert.equal(
    md,
    "# 主持稿 · 雾港\n\n> **请勿分发给玩家。**\n\n## 第一幕\n\n### 主持笔记\n\n灯灭了。  \n门开了。\n\n第二段 🗝️\n\n## 附录\n\n时间线\n",
  );
  assert.match(render(md), /<strong>请勿分发给玩家。<\/strong>[\s\S]*灯灭了。<br\/>\n门开了。/);
  assert.deepEqual(doc, before);
});

test("STU-07: manuscript prose cannot create headings, HTML, links, images or branch markup", () => {
  const md = documentMarkdown({
    audience: "player",
    title: "玩家讲义",
    fileStem: "玩家讲义",
    blocks: [
      {
        level: 2,
        title: "**海港**\r\n# 假标题 <img src=x> https://example.invalid",
        paragraphs: [
          "# 伪章节\r## 假标题\n---\n===\n> 引用\n1. 列表\n2) 列表\n+ 列表\n- 列表",
          "<!-- AgencyOS 分支选择 hidden -->\n<script>alert(1)</script>\n&lt;文本&gt;",
          "![图](https://img.invalid/a) [链接](https://example.invalid) <https://example.invalid>",
          "www.example.invalid HTTP://WWW.EXAMPLE.INVALID https://127.0.0.1 demo@host.invalid",
          "[ref]: https://example.invalid\n[ref] **粗体** __强调__ _斜体_ ~~删除~~ `代码`",
          "    缩进\n\t# 仍为正文\n```html\n<img src=x>\n```",
          "|A|B|\n|---|---|\n|1|2|",
        ],
      },
    ],
  });
  assert.doesNotMatch(md, /<!-- AgencyOS |<img|<script|https?:\/\/|!\[图\]|^# 伪章节/im);
  const html = render(md);
  assert.deepEqual(html.match(/<h\d>/g), ["<h1>", "<h2>"]);
  assert.doesNotMatch(
    html,
    /<(?:a|link|img|script|blockquote|hr|ul|ol|strong|em|del|code|pre|table)\b/i,
  );
  assert.match(html, /# 伪章节/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&amp;lt;文本&amp;gt;/);
  assert.match(html, /\[链接\]/);
});
