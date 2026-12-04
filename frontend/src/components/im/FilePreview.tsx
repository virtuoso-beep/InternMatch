import { useEffect, useRef, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { useFitWidth } from "./useFitWidth";
import { api } from "@/lib/api";

/**
 * Shrinks its content to the width of the box it is in, so a page (a Word document, a printed form) is shown
 * whole, never cut on the left or right. It is never enlarged past its own size.
 */
export function FitToWidth({ children, className }: { children: ReactNode; className?: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useFitWidth(outer, inner);
  return (
    <div ref={outer} className={className} style={{ overflowX: "hidden" }}>
      <div ref={inner} style={{ width: "max-content", minWidth: "100%" }}>
        {children}
      </div>
    </div>
  );
}

/**
 * Shows a stored file inside a dialog: PDF and images as they are, Word files drawn as pages (or as text).
 * `path` is the API path of the file (it accepts ?inline=1 and ?preview=text).
 */
export function FilePreview({
  path,
  fileName,
  mimeType,
}: {
  path: string;
  fileName: string;
  mimeType: string | null | undefined;
}) {
  const url = `/api/v1${path}`;
  const name = fileName.toLowerCase();
  const mime = mimeType ?? "";
  const kind =
    mime === "application/pdf" || name.endsWith(".pdf")
      ? "pdf"
      : mime.startsWith("image/") || /\.(png|jpe?g)$/.test(name)
        ? "image"
        : name.endsWith(".docx")
          ? "word"
          : "other";
  const [paragraphs, setParagraphs] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [rendered, setRendered] = useState<"loading" | "done" | "failed">("loading");
  const page = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // Word pages are drawn at their real size (8.5 in wide); shrink them to the dialog so nothing is cut off.
  useFitWidth(box, page, rendered === "done");
  useEffect(() => {
    if (kind !== "word") return;
    let active = true;
    setRendered("loading");
    setParagraphs(null);
    setError("");
    // The real document (docx-preview, loaded only when a Word file is opened). If it cannot be drawn,
    // fall back to the text read on the server.
    (async () => {
      try {
        const response = await fetch(url, { credentials: "same-origin" });
        if (!response.ok) throw new Error("The file could not be loaded.");
        const blob = await response.blob();
        const { renderAsync } = await import("docx-preview");
        if (!active || !page.current) return;
        page.current.innerHTML = "";
        await renderAsync(blob, page.current, page.current, {
          className: "docx",
          inWrapper: true,
          breakPages: true,
          ignoreLastRenderedPageBreak: true,
          useBase64URL: true,
        });
        if (active) setRendered("done");
      } catch {
        if (!active) return;
        setRendered("failed");
        api<{ paragraphs: string[] }>(`${path}?preview=text`)
          .then((value) => active && setParagraphs(value.paragraphs))
          .catch((cause: Error) => active && setError(cause.message));
      }
    })();
    return () => {
      active = false;
    };
  }, [kind, path, url]);
  const frame = "h-[60vh] w-full rounded-lg border bg-muted/30";
  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="truncate font-medium" title={fileName}>
          {fileName}
        </span>
        <a className="inline-flex shrink-0 items-center gap-1 text-brand underline" href={url}>
          <Download size={14} aria-hidden="true" />
          Download
        </a>
      </div>
      {kind === "pdf" && (
        // view=FitH: the browser's PDF viewer opens each page at the full width of the box (no cut-off).
        <iframe
          title={`Preview of ${fileName}`}
          src={`${url}?inline=1#view=FitH&navpanes=0`}
          className={frame}
        />
      )}
      {kind === "image" && (
        <div className={frame + " overflow-auto p-2"}>
          <img
            src={`${url}?inline=1`}
            alt={`Submitted ${fileName}`}
            className="mx-auto max-w-full"
          />
        </div>
      )}
      {kind === "word" && (
        <div
          ref={box}
          className={frame + " overflow-y-auto overflow-x-hidden"}
          hidden={rendered === "failed"}
        >
          {rendered === "loading" && (
            <p role="status" className="p-6 text-sm text-muted-foreground">
              Opening the document…
            </p>
          )}
          {/* docx-preview draws the pages here, with the document's own fonts, tables and pictures. */}
          <div
            ref={page}
            className="docx-review"
            style={{ width: "max-content", minWidth: "100%" }}
          />
        </div>
      )}
      {kind === "word" && rendered === "failed" && (
        <div
          className={
            frame + " overflow-y-auto bg-white p-8 text-sm leading-relaxed text-neutral-900"
          }
        >
          <p className="mb-4 rounded bg-muted px-3 py-1.5 text-xs text-muted-foreground">
            This Word file could not be shown as it looks, so here is its text. Download it to see
            the layout.
          </p>
          {error && <p role="alert">{error}</p>}
          {!paragraphs && !error && <p role="status">Loading the text…</p>}
          {paragraphs?.length === 0 && <p>No text was found in this file. Download it to check.</p>}
          {paragraphs?.map((text, i) => (
            <p key={i} className="mb-2 whitespace-pre-wrap">
              {text}
            </p>
          ))}
        </div>
      )}
      {kind === "other" && (
        <div
          className={
            frame +
            " flex items-center justify-center p-6 text-center text-sm text-muted-foreground"
          }
        >
          This file type cannot be previewed. Use Download to open it.
        </div>
      )}
    </div>
  );
}
