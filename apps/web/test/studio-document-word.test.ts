import assert from "node:assert/strict";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import type { Project } from "../../../packages/studio-core/project.js";
import {
  projectDocument,
  type ProjectDocument,
} from "../../../packages/studio-core/projectDocument.js";
import { documentWord } from "../src/platform/studio-lab/document/word";

const host: ProjectDocument = {
  audience: "host",
  title: "主持稿 · 雾港",
  warning: "仅供主持使用，请勿分发给玩家。",
  fileStem: "NOT-IN-BODY",
  blocks: [
    { level: 2, title: "第一章", paragraphs: [] },
    {
      level: 3,
      title: "码头",
      paragraphs: ["灯熄了。\r\n  The pier is empty.  ", "潮水退了。".repeat(900)],
    },
    { level: 2, title: "第二章", paragraphs: ["指针停了。"] },
    { level: 2, title: "附录", paragraphs: ["时间线"] },
  ],
};

function parts(doc: ProjectDocument) {
  const bytes = documentWord(doc);
  assert.ok(bytes instanceof Uint8Array);
  assert.deepEqual([...bytes.subarray(0, 4)], [80, 75, 3, 4]);
  return Object.fromEntries(
    Object.entries(unzipSync(bytes)).map(([name, data]) => [name, strFromU8(data)]),
  );
}

test("STU-07: Word is an editable OOXML package with only local document, style and footer parts", () => {
  const before = structuredClone(host);
  const extra = { ...host, project: { author: "PRIVATE" }, image: "data:image/png;base64,PRIVATE" };
  const files = parts(extra);
  assert.deepEqual(host, before);
  assert.deepEqual(Object.keys(files).sort(), [
    "[Content_Types].xml",
    "_rels/.rels",
    "word/_rels/document.xml.rels",
    "word/document.xml",
    "word/footer1.xml",
    "word/styles.xml",
  ]);
  assert.match(files["[Content_Types].xml"], /wordprocessingml\.document\.main\+xml/);
  assert.match(files["_rels/.rels"], /Target="word\/document\.xml"/);
  assert.match(files["word/_rels/document.xml.rels"], /Target="styles\.xml"/);
  assert.match(files["word/_rels/document.xml.rels"], /Target="footer1\.xml"/);
  assert.doesNotMatch(
    Object.values(files).join(""),
    /PRIVATE|NOT-IN-BODY|TargetMode|w:fld|w:instrText|w:hyperlink|w:drawing|w:object|w:altChunk/,
  );
  assert.deepEqual(documentWord(extra), documentWord(host));
});

test("STU-07: A4 Word headings start later sections on new pages without pinning the body", () => {
  const files = parts(host);
  const body = files["word/document.xml"];
  const styles = files["word/styles.xml"];
  assert.match(body, /<w:pgSz w:w="11906" w:h="16838"\/>/);
  assert.match(styles, /w:ascii="Calibri".*w:eastAsia="宋体"/);
  assert.match(styles, /w:eastAsia="微软雅黑"/);
  assert.deepEqual(
    [...styles.matchAll(/<w:outlineLvl w:val="(\d+)"/g)].map((m) => m[1]),
    ["0", "1"],
  );
  assert.doesNotMatch(styles.split("</w:style>")[0], /keepLines|keepNext/);
  const paragraphs = [...body.matchAll(/<w:p>.*?<\/w:p>/gs)].map((m) => m[0]);
  assert.equal(paragraphs.length, 10);
  assert.match(paragraphs[0], /Title.*主持稿 · 雾港/);
  assert.match(paragraphs[1], /Warning.*请勿分发给玩家/);
  assert.match(paragraphs[2], /Heading1.*第一章/);
  assert.match(paragraphs[3], /Heading2.*码头/);
  assert.ok(
    paragraphs[4].includes('灯熄了。</w:t><w:br/><w:t xml:space="preserve">  The pier is empty.  '),
  );
  assert.ok(paragraphs[5].includes(host.blocks[1].paragraphs[1]));
  assert.deepEqual(
    paragraphs.flatMap((p, i) => (p.includes("pageBreakBefore") ? [i] : [])),
    [6, 8],
  );
  assert.doesNotMatch(body, /<w:br w:type="page"/);
  for (const p of paragraphs.filter((p) => p.includes('w:val="Normal"')))
    assert.doesNotMatch(p, /keepNext|keepLines/);
  const empty = parts({ ...host, warning: undefined, blocks: [] })["word/document.xml"];
  assert.match(empty, /请勿分发给玩家/);
  assert.doesNotMatch(empty, /pageBreakBefore/);
});

test("STU-07: Word treats special characters, line breaks, URLs and XML-like text as literal prose", () => {
  const xml = parts({
    ...host,
    title: "测试 & < > \" ' 𠮷 🚢",
    warning: "\u000b仅供主持使用",
    blocks: [
      {
        level: 2,
        title: "序\ud800言",
        paragraphs: [
          "\t甲\r\n\n乙\r丙\u2028丁\u2029戊\u0000\u000e\ufffe\uffff\udfff",
          '</w:t><w:fldSimple w:instr="PAGE"/> https://example.invalid',
        ],
      },
    ],
  })["word/document.xml"];
  assert.doesNotMatch(xml, /[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu);
  assert.match(xml, /测试 &amp; &lt; &gt; &quot; &apos; 𠮷 🚢/);
  assert.match(xml, /�仅供主持使用/);
  assert.match(xml, /序�言/);
  assert.match(xml, /戊�{5}/);
  assert.match(xml, /&lt;\/w:t&gt;&lt;w:fldSimple/);
  assert.doesNotMatch(xml, /<w:fldSimple|<w:hyperlink/);
  assert.equal(xml.match(/<w:br\/>/g)?.length, 5);
  assert.equal(xml.match(/<w:tab\/>/g)?.length, 1);
});

test("STU-07: Word respects localized projection labels and never includes GM secrets in handouts", () => {
  const project: Project<unknown> = {
    id: "INTERNAL-ID",
    formatVersion: 3,
    title: "PRIVATE-TITLE",
    info: { author: "PRIVATE-AUTHOR" },
    rules: [],
    outline: "PRIVATE-OUTLINE",
    appendix: "PRIVATE-APPENDIX",
    chapters: [
      {
        id: "CHAPTER-ID",
        title: "Wharf",
        resources: ["MAP-ID"],
        blocks: [
          { id: "BLOCK-ID", kind: "公开描述", text: "Beacon & Swallow" },
          { id: "NOTE-ID", kind: "主持笔记", text: "PRIVATE-NOTE" },
        ],
      },
    ],
    library: [
      {
        id: "MAP-ID",
        kind: "地图",
        name: "PRIVATE-MAP",
        detail: "PRIVATE-DETAIL",
        image: "data:image/png;base64,HIDDEN",
      },
    ],
  };
  for (const locale of ["en", "zh"] as const)
    for (const audience of ["player", "host"] as const) {
      const doc = projectDocument(project, { locale, audience, chapterIds: ["CHAPTER-ID"] });
      const files = parts(doc);
      const text = Object.values(files).join("");
      assert.doesNotMatch(text, /INTERNAL-ID|BLOCK-ID|NOTE-ID|CHAPTER-ID|MAP-ID|base64|data:image/);
      assert.match(text, /Beacon &amp; Swallow/);
      assert.ok(files["word/footer1.xml"].includes(doc.warning ?? doc.title));
      if (audience === "host") assert.match(text, /PRIVATE-NOTE/);
      else {
        assert.doesNotMatch(text, /PRIVATE-|GM only|含剧本秘密/);
        assert.deepEqual(parts({ ...doc, warning: "Only for the GM" }), files);
      }
      if (locale === "en") assert.doesNotMatch(files["word/footer1.xml"], /\p{Script=Han}/u);
    }
});
