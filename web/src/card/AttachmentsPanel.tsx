// The card's Images panel: a drop zone, its images (each opens larger in a
// lightbox, and can be removed), and an Upload button. An image pasted
// anywhere in the drawer outside a text field is attached too. A file Orbit
// won't show as an image (an SVG an import brought) is offered as a download
// only, never drawn or opened in the app's origin.

import { useEffect, useEffectEvent, useState } from "react";
import { createPortal } from "react-dom";
import type { AttachmentView } from "../../../src/core/files.ts";
import { useOrbit } from "../orbit/context.tsx";
import { CloseIcon } from "../ui/icons.tsx";
import { SectionPanel } from "../ui/Panel.tsx";
import { toast } from "../ui/toast.ts";
import type { CardActions } from "./detail.ts";

function formatBytes(value: number): string {
  const bytes = value || 0;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function imageFiles(files: FileList | readonly File[] | null | undefined): File[] {
  return [...(files ?? [])].filter((file) => file.type.startsWith("image/"));
}

function failure(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

interface Lightbox {
  src: string;
  title: string;
}

export function AttachmentsPanel({ ticketId, attachments, refresh }: { ticketId: string; attachments: AttachmentView[]; refresh: CardActions["refresh"] }) {
  const app = useOrbit();
  const [dragOver, setDragOver] = useState(false);
  const [lightbox, setLightbox] = useState<Lightbox | null>(null);

  /** Attaches the images among `files`, one by one; throws the first refusal. */
  const upload = async (files: File[]): Promise<void> => {
    if (!files.length) {
      toast.warning("No image files found");
      return;
    }
    for (const file of files) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await app.client.attachments.create(ticketId, bytes, { mime_type: file.type || "application/octet-stream", original_name: file.name || "image" }, app.hint());
    }
    refresh();
    toast.success(files.length === 1 ? "Image attached" : `${files.length} images attached`);
  };

  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target?.closest("#drawerInner") || target.closest("input, textarea, [contenteditable='true']")) return;
    const files = imageFiles(event.clipboardData?.files);
    if (!files.length) return;
    event.preventDefault();
    upload(files).catch((error: unknown) => toast.error(failure(error, "Paste upload failed")));
  });
  useEffect(() => {
    const paste = (event: ClipboardEvent): void => onPaste(event);
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, []);

  const remove = async (attachmentId: string): Promise<void> => {
    try {
      await app.call(() => app.client.attachments.remove(ticketId, attachmentId, app.hint()));
    } catch {
      return;
    }
    refresh();
    toast.success("Image removed");
  };

  return (
    <SectionPanel section="images" title="Images" className="attachments-panel" attrs={{ "data-attachment-section": "", "data-ticket-id": ticketId }}>
      <div className="settings-row">
        <div
          className={`attachment-dropzone${dragOver ? " is-dragover" : ""}`}
          data-attachment-dropzone=""
          tabIndex={0}
          onDragOver={(event) => {
            event.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragOver(false);
            upload(imageFiles(event.dataTransfer.files)).catch((error: unknown) => toast.error(failure(error, "Upload failed")));
          }}
        >
          <strong>Paste, drag, or upload images</strong>
          <span>PNG, JPG, GIF, WebP, or AVIF up to 10 MB each. SVG isn't taken: it can carry script.</span>
        </div>
        {attachments.length ? (
          <div className="attachment-grid">
            {attachments.map((attachment) => (
              <AttachmentCard key={attachment.id} ticketId={ticketId} attachment={attachment} onOpen={setLightbox} onRemove={() => void remove(attachment.id)} />
            ))}
          </div>
        ) : (
          <p className="description attachment-empty-state">No images attached yet.</p>
        )}
        <label className="attachment-upload-button detail-action-btn" role="button" data-variant="ghost" tabIndex={0}>
          Upload
          <input
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
            multiple
            data-attachment-input=""
            onChange={(event) => {
              const input = event.currentTarget;
              upload(imageFiles(input.files)).then(
                () => {
                  input.value = "";
                },
                (error: unknown) => toast.error(failure(error, "Upload failed"))
              );
            }}
          />
        </label>
      </div>
      {lightbox ? <AttachmentLightbox src={lightbox.src} title={lightbox.title} onClose={() => setLightbox(null)} /> : null}
    </SectionPanel>
  );
}

/** An image's address while it's shown; released when it goes (the browser edition's are object URLs). */
function useImageUrl(ticketId: string, attachmentId: string, missing: boolean): string {
  const app = useOrbit();
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (missing) return;
    let gone = false;
    let release = (): void => undefined;
    app.client.attachments.url(ticketId, attachmentId, app.hint()).then(
      (image) => {
        if (gone) {
          image.release();
          return;
        }
        release = () => image.release();
        setUrl(image.url);
      },
      () => undefined
    );
    return () => {
      gone = true;
      release();
    };
  }, [app, ticketId, attachmentId, missing]);
  return url;
}

function AttachmentCard({ ticketId, attachment, onOpen, onRemove }: { ticketId: string; attachment: AttachmentView; onOpen: (lightbox: Lightbox) => void; onRemove: () => void }) {
  const src = useImageUrl(ticketId, attachment.id, attachment.missing);
  const name = attachment.original_name || "image";
  const meta = (
    <div className="attachment-card-meta">
      <strong>{name}</strong>
      <span>{`${formatBytes(attachment.size_bytes)} · ${attachment.mime_type || "image"}`}</span>
    </div>
  );
  if (attachment.download_only && !attachment.missing) {
    const extension = (/\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1] ?? "").toUpperCase();
    return (
      <article className="attachment-card is-file">
        <a className="attachment-file-thumb" href={src || undefined} download={name} data-download-attachment={attachment.id} aria-label={`Download ${name}`}>
          <span>{extension || "File"}</span>
          <small>Download</small>
        </a>
        <div className="attachment-card-meta">
          <strong>{name}</strong>
          <span>{`${formatBytes(attachment.size_bytes)} · download only`}</span>
        </div>
        <button type="button" className="attachment-delete" data-delete-attachment={attachment.id} aria-label="Remove file" onClick={onRemove}>
          <CloseIcon />
        </button>
      </article>
    );
  }
  if (attachment.missing) {
    return (
      <article className="attachment-card is-missing">
        <div className="attachment-missing-thumb">Missing</div>
        {meta}
        <button type="button" className="attachment-delete" data-delete-attachment={attachment.id} aria-label="Remove missing image" onClick={onRemove}>
          <CloseIcon />
        </button>
      </article>
    );
  }
  return (
    <article className="attachment-card">
      <button type="button" className="attachment-thumb-button" data-no-arc="" data-open-lightbox={src} data-lightbox-title={name} onClick={() => (src ? onOpen({ src, title: name }) : undefined)}>
        <img src={src || undefined} alt={name} loading="lazy" />
      </button>
      {meta}
      <button type="button" className="attachment-delete" data-delete-attachment={attachment.id} aria-label="Remove image" onClick={onRemove}>
        <CloseIcon />
      </button>
    </article>
  );
}

/** An image at full size over the page; its close button, a click beside it or Escape closes it. */
function AttachmentLightbox({ src, title, onClose }: Lightbox & { onClose: () => void }) {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      // Marked handled, so the app's Escape doesn't close the card under it too.
      event.preventDefault();
      close();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
  return createPortal(
    <div
      className="attachment-lightbox"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="attachment-lightbox-panel" role="dialog" aria-modal="true" aria-label={title}>
        <button type="button" className="attachment-lightbox-close" aria-label="Close image" onClick={onClose}>
          <CloseIcon />
        </button>
        <img src={src} alt={title} />
        <p>{title}</p>
      </div>
    </div>,
    document.body
  );
}
