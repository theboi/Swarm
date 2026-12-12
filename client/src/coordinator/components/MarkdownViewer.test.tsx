import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { MarkdownViewer } from "./MarkdownViewer";
import { EdenOverlayProvider } from "@/components/overlay/EdenOverlayProvider";
import { useEdenModal } from "@/components/overlay/EdenOverlayProvider/useEdenModal";
import type { MarkdownDocument } from "../api";

function FilePreview({ document, onClose }: { document: MarkdownDocument; onClose: () => void }) {
  const { modal } = useEdenModal({ title: document.filename, defaultOpen: true, onClose, content: <MarkdownViewer document={document} /> });
  return modal;
}

afterEach(cleanup);

describe("MarkdownViewer", () => {
  it("sanitizes rendered Markdown, focuses its Close control, and closes by keyboard", async () => {
    const user = userEvent.setup();
    let closed = false;
    render(<FilePreview document={{ filename: "review.md", content: "# Review\n\n<script>window.evil = true</script>" }} onClose={() => { closed = true; }} />, { wrapper: EdenOverlayProvider });

    const viewer = screen.getByRole("dialog", { name: "review.md" });
    expect(screen.getByRole("heading", { name: "Review" })).toBeVisible();
    expect(viewer.querySelector("script")).toBeNull();
    expect(viewer).toContainElement(document.activeElement as HTMLElement);
    await user.keyboard("{Escape}");
    expect(closed).toBe(true);
  });

  it("renders the original Markdown when source view is selected", () => {
    render(<MarkdownViewer document={{ filename: "notes.md", content: "# Notes\n\n- One" }} showSource />);
    expect(screen.getByText("# Notes - One")).toHaveClass("file-markdown-source");
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("renders a supported image as an image", () => {
    render(<MarkdownViewer document={{ filename: "photo.png", content: "aGVsbG8=", imageMimeType: "image/png" }} />);
    expect(screen.getByRole("img", { name: "photo.png" })).toHaveAttribute("src", "data:image/png;base64,aGVsbG8=");
  });

  it("highlights source code without parsing it as Markdown", () => {
    render(<FilePreview document={{ filename: "app.ts", content: "const heading = '# not Markdown';" }} onClose={() => undefined} />, { wrapper: EdenOverlayProvider });

    const viewer = screen.getByRole("dialog", { name: "app.ts" });
    expect(viewer.querySelector("pre")).toHaveTextContent("const heading = '# not Markdown';");
    expect(viewer.querySelector("h1")).toBeNull();
    expect(viewer.querySelector(".hljs-keyword")).toHaveTextContent("const");
  });
  it.each(["snippet.unknown", "snippet.html"])("renders source markup as text in %s", (filename) => {
    const { container } = render(<MarkdownViewer document={{ filename, content: "<script>window.evil = true</script>" }} />);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("pre")).toHaveTextContent("<script>window.evil = true</script>");
  });

});
