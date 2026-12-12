import { useState } from "react";
import { CodeViewer } from "./CodeViewer";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";

import type { MarkdownDocument } from "../api.js";

export function isMarkdownDocument(document: MarkdownDocument): boolean {
  return !document.imageMimeType && /\.(?:md|markdown)$/i.test(document.filename);
}

export function MarkdownViewer({ document: markdown, showSource = false }: { document: MarkdownDocument; showSource?: boolean }) {
  const [imageError, setImageError] = useState(false);
  if (markdown.imageMimeType) return imageError ? <p role="alert">This image could not be displayed.</p> :
    <img className="file-preview-image" src={`data:${markdown.imageMimeType};base64,${markdown.content}`} alt={markdown.filename} onError={() => setImageError(true)} />;
  if (!isMarkdownDocument(markdown)) return <CodeViewer filename={markdown.filename} content={markdown.content} />;
  return <div className="file-markdown-preview">
    {showSource ? <pre className="file-markdown-source">{markdown.content}</pre> :
      <article className="markdown-content"><ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>{markdown.content}</ReactMarkdown></article>}
  </div>;
}
