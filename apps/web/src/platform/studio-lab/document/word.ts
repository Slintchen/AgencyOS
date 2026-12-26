import { strToU8, zipSync } from "fflate";
import type { ProjectDocument } from "../../../../../../packages/studio-core/projectDocument.js";

const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packaging = "http://schemas.openxmlformats.org/package/2006";
const mime = "application/vnd.openxmlformats-officedocument.wordprocessingml";
const xml = (body: string) =>
  strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${body}`);

// Only these parts and internal relationships exist, regardless of the manuscript's contents.
const types = xml(`<Types xmlns="${packaging}/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="${mime}.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="${mime}.styles+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="${mime}.footer+xml"/>
</Types>`);
const rootRels = xml(`<Relationships xmlns="${packaging}/relationships">
  <Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/>
</Relationships>`);
const documentRels = xml(`<Relationships xmlns="${packaging}/relationships">
  <Relationship Id="rId1" Type="${office}/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="${office}/footer" Target="footer1.xml"/>
</Relationships>`);

const headingFont = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="微软雅黑"/>';
const styles = xml(`<w:styles xmlns:w="${word}">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/><w:qFormat/>
    <w:pPr><w:widowControl/><w:spacing w:after="140" w:line="330" w:lineRule="auto"/></w:pPr>
    <w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="宋体"/>
      <w:color w:val="233541"/><w:sz w:val="23"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Title">
    <w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:keepLines/>
      <w:pBdr><w:bottom w:val="single" w:sz="12" w:space="7" w:color="B0874B"/></w:pBdr>
      <w:spacing w:after="340" w:line="270" w:lineRule="auto"/>
    </w:pPr>
    <w:rPr>${headingFont}<w:b/><w:color w:val="152F3D"/><w:sz w:val="52"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Warning">
    <w:name w:val="Warning"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>
    <w:pPr><w:keepLines/>
      <w:pBdr><w:left w:val="single" w:sz="22" w:space="7" w:color="A13929"/></w:pBdr>
      <w:shd w:val="clear" w:fill="FFF0E5"/><w:ind w:left="200"/>
    </w:pPr>
    <w:rPr>${headingFont}<w:b/><w:color w:val="8A2F23"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepLines/><w:spacing w:before="300" w:after="160" w:line="280" w:lineRule="auto"/>
      <w:outlineLvl w:val="0"/></w:pPr>
    <w:rPr>${headingFont}<w:b/><w:color w:val="085A5A"/><w:sz w:val="36"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepLines/><w:spacing w:before="220" w:after="100" w:line="280" w:lineRule="auto"/>
      <w:outlineLvl w:val="1"/></w:pPr>
    <w:rPr>${headingFont}<w:b/><w:color w:val="28526A"/><w:sz w:val="28"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Footer">
    <w:name w:val="footer"/><w:basedOn w:val="Normal"/>
    <w:pPr><w:pBdr><w:top w:val="single" w:sz="5" w:space="6" w:color="B8CACB"/></w:pBdr>
      <w:spacing w:after="0"/><w:jc w:val="right"/></w:pPr>
    <w:rPr>${headingFont}<w:color w:val="49636D"/><w:sz w:val="18"/></w:rPr>
  </w:style>
</w:styles>`);

function paragraph(text: string, style: string, keepNext = false, newPage = false) {
  // XML 1.0 excludes C0 controls (except tab/CR/LF), lone surrogates and U+FFFE/U+FFFF.
  // Unicode mode preserves valid pairs, including CJK extensions and emoji.
  const content = text
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu, "\uFFFD")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")
    .replace(
      /\r\n?|[\n\t\u2028\u2029]/gu,
      (mark) => `</w:t>${mark === "\t" ? "<w:tab/>" : "<w:br/>"}<w:t xml:space="preserve">`,
    );
  return `<w:p><w:pPr><w:pStyle w:val="${style}"/>${keepNext ? "<w:keepNext/>" : ""}${newPage ? "<w:pageBreakBefore/>" : ""}</w:pPr><w:r><w:t xml:space="preserve">${content}</w:t></w:r></w:p>`;
}

export function documentWord(doc: ProjectDocument): Uint8Array {
  const body = [paragraph(doc.title, "Title")];
  let label = doc.title;
  if (doc.audience === "host") {
    label = doc.warning?.trim() ? doc.warning : "主持稿，含剧透，请勿分发给玩家。";
    body.push(paragraph(label, "Warning"));
  }
  let seenChapter = false;
  for (const block of doc.blocks) {
    const chapter = block.level === 2;
    // Page-break on the heading itself, never add a blank break paragraph or bind a whole section.
    body.push(
      paragraph(
        block.title,
        chapter ? "Heading1" : "Heading2",
        block.paragraphs.length > 0,
        chapter && seenChapter,
      ),
    );
    if (chapter) seenChapter = true;
    for (const text of block.paragraphs) body.push(paragraph(text, "Normal"));
  }
  const document = xml(`<w:document xmlns:w="${word}" xmlns:r="${office}"><w:body>${body.join("")}
    <w:sectPr><w:footerReference w:type="default" r:id="rId2"/>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1280" w:right="1440" w:bottom="1340" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr></w:body></w:document>`);
  // Both the host warning and the generic player title are short, localized projection labels.
  const footer = paragraph(label, "Footer");
  return zipSync(
    {
      "[Content_Types].xml": types,
      "_rels/.rels": rootRels,
      "word/_rels/document.xml.rels": documentRels,
      "word/document.xml": document,
      "word/styles.xml": styles,
      "word/footer1.xml": xml(`<w:ftr xmlns:w="${word}">${footer}</w:ftr>`),
    },
    { mtime: new Date(2000, 0, 1) },
  );
}
