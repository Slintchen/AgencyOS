import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { safeMarkdownUrl } from "./helpers";

// A rulebook written in Markdown: CommonMark with GitHub's tables, task lists and strikethrough.
// Raw HTML in the document is shown as text (no rehype-raw), and URLs pass `safeMarkdownUrl`.

const components: Components = {
  a: ({ node: _node, href, children, ...rest }) =>
    href?.startsWith("#") ? (
      <a href={href} {...rest}>
        {children}
      </a>
    ) : href ? (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow" {...rest}>
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ node: _node, src, alt }) =>
    src ? (
      <img src={String(src)} alt={alt ?? ""} loading="lazy" referrerPolicy="no-referrer" />
    ) : (
      <span className="rb-md-missing-image">{alt ? `[图片：${alt}]` : "[图片]"}</span>
    ),
  table: ({ node: _node, children }) => (
    <div className="rb-md-table">
      <table>{children}</table>
    </div>
  ),
};

export function MarkdownView({ source }: { source: string }) {
  return (
    <div className="rb-markdown">
      <Markdown remarkPlugins={[remarkGfm]} urlTransform={safeMarkdownUrl} components={components}>
        {source}
      </Markdown>
    </div>
  );
}
