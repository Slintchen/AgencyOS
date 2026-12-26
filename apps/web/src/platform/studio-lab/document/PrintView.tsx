import { Fragment } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { ProjectDocument } from "../../../../../../packages/studio-core/projectDocument.js";
import "./print.css";
import sheetStyles from "./print.css?inline";

// A projection is plain text. Never re-interpret its contents as HTML, Markdown or asset URLs.
export function PrintView({ doc }: { doc: ProjectDocument }) {
  return (
    <article className="studio-print-document" data-audience={doc.audience}>
      <h1>{doc.title}</h1>
      {doc.warning && <p className="studio-print-warning">{doc.warning}</p>}
      {doc.blocks.map(({ level, title, paragraphs }, index) => (
        <Fragment key={index}>
          {level === 2 ? <h2>{title}</h2> : <h3>{title}</h3>}
          {paragraphs.map((text, i) => (
            <p key={i}>{text}</p>
          ))}
        </Fragment>
      ))}
    </article>
  );
}

let discardPrevious: (() => void) | undefined;

export function printDocument(doc: ProjectDocument): void {
  discardPrevious?.();
  // Use an empty, local browsing context, not a copy of the editor or its stylesheets.
  const frame = document.createElement("iframe");
  frame.dataset.studioPrint = "";
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  document.body.appendChild(frame);
  const target = frame.contentWindow;
  const listeners = new AbortController();
  let unmount: (() => void) | undefined;
  const discard = () => {
    if (discardPrevious !== discard) return;
    discardPrevious = undefined;
    listeners.abort();
    unmount?.();
    frame.remove();
  };
  discardPrevious = discard;
  const previousTitle = document.title;
  try {
    if (!target || typeof target.print !== "function") throw Error("打印不可用");
    const sheet = target.document;
    sheet.documentElement.lang = document.documentElement.lang;
    sheet.documentElement.dataset.studioPrint = "";
    sheet.title = doc.fileStem;
    const style = sheet.createElement("style");
    style.textContent = sheetStyles;
    sheet.head.appendChild(style);
    const root = createRoot(sheet.body);
    unmount = () => root.unmount();
    flushSync(() => root.render(<PrintView doc={doc} />));

    // Keep the frame alive in browsers whose print() returns before the dialog closes.
    // The next interaction also retires it if printing was silently blocked.
    const { signal } = listeners;
    target.addEventListener("afterprint", discard, { signal });
    for (const event of ["pointerdown", "keydown", "click", "pagehide"]) {
      window.addEventListener(event, discard, { capture: true, signal });
    }
    // Some browsers suggest a PDF filename from the parent tab, not the frame.
    document.title = doc.fileStem;
    target.print();
  } catch {
    discard();
    throw Error("无法打开打印窗口，请检查浏览器的打印权限后重试。");
  } finally {
    document.title = previousTitle;
  }
}
