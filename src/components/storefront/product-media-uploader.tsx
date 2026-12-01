'use client';

import * as React from 'react';
import { toast } from 'sonner';
import { ArrowLeft, ArrowRight, ImagePlus, Loader2, Trash2, UploadCloud } from 'lucide-react';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ACCEPTED_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);

export function extractMediaAssetId(url: string): string | null {
  const match = /^\/api\/storefront\/media\/([a-zA-Z0-9_-]+)$/.exec(url.trim());
  return match ? match[1] : null;
}

async function readImageDimensions(file: File): Promise<{ width: number | null; height: number | null }> {
  if (typeof window === 'undefined') return { width: null, height: null };
  const objectUrl = URL.createObjectURL(file);
  try {
    const dims = await new Promise<{ width: number | null; height: number | null }>((resolve) => {
      const img = new window.Image();
      img.onload = () => resolve({ width: img.naturalWidth || null, height: img.naturalHeight || null });
      img.onerror = () => resolve({ width: null, height: null });
      img.src = objectUrl;
    });
    return dims;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function uploadMediaFile(
  file: File,
  ownerType: 'product' | 'storefront_logo' | 'storefront_hero',
  ownerId?: string | null,
): Promise<{ url: string; id: string }> {
  if (!ACCEPTED_TYPES.has((file.type || '').toLowerCase())) {
    throw new Error('Use PNG, JPEG, WebP, or GIF images.');
  }
  if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
    throw new Error('Each image must be 5 MB or smaller.');
  }
  const dims = await readImageDimensions(file);
  const fd = new FormData();
  fd.append('file', file);
  fd.append('ownerType', ownerType);
  if (ownerId) fd.append('ownerId', ownerId);
  if (dims.width) fd.append('width', String(dims.width));
  if (dims.height) fd.append('height', String(dims.height));

  const res = await fetch('/api/storefront/media', { method: 'POST', body: fd });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; id?: string; url?: string; error?: string };
  if (!res.ok || !body.ok || !body.url || !body.id) {
    throw new Error(body.error || 'Image upload failed.');
  }
  return { url: body.url, id: body.id };
}

export async function deleteRemovedMediaAssets(previousUrls: string[], nextUrls: string[]): Promise<void> {
  const kept = new Set(nextUrls);
  const ids = previousUrls
    .filter((url) => !kept.has(url))
    .map(extractMediaAssetId)
    .filter((id): id is string => !!id);
  await Promise.all(
    ids.map((id) => fetch(`/api/storefront/media/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {})),
  );
}

interface ProductMediaUploaderProps {
  ownerId?: string | null;
  urls: string[];
  onUrlsChange: (urls: string[]) => void;
  queuedFiles?: File[];
  onQueuedFilesChange?: (files: File[]) => void;
  maxFiles?: number;
  disabled?: boolean;
  compact?: boolean;
}

export function ProductMediaUploader({
  ownerId,
  urls,
  onUrlsChange,
  queuedFiles = [],
  onQueuedFilesChange,
  maxFiles = 6,
  disabled = false,
  compact = false,
}: ProductMediaUploaderProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [uploadingCount, setUploadingCount] = React.useState(0);
  const [dragging, setDragging] = React.useState(false);
  const sessionUploadedIds = React.useRef<Set<string>>(new Set());

  const previews = React.useMemo(
    () => queuedFiles.map((file) => ({ file, previewUrl: URL.createObjectURL(file) })),
    [queuedFiles],
  );
  React.useEffect(() => {
    return () => {
      for (const item of previews) URL.revokeObjectURL(item.previewUrl);
    };
  }, [previews]);

  const totalCount = urls.length + queuedFiles.length;
  const remaining = Math.max(0, maxFiles - totalCount);

  async function handleFiles(fileList: FileList | File[]) {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const valid: File[] = [];
    for (const file of incoming) {
      if (!ACCEPTED_TYPES.has((file.type || '').toLowerCase())) {
        toast.error(`${file.name}: use PNG, JPEG, WebP, or GIF.`);
        continue;
      }
      if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
        toast.error(`${file.name}: must be 5 MB or smaller.`);
        continue;
      }
      valid.push(file);
    }
    if (valid.length === 0) return;

    const accepted = valid.slice(0, remaining);
    if (valid.length > remaining) {
      toast.error(`Up to ${maxFiles} images per product.`);
    }
    if (accepted.length === 0) return;

    if (!ownerId) {
      onQueuedFilesChange?.([...queuedFiles, ...accepted].slice(0, maxFiles));
      return;
    }

    setUploadingCount((c) => c + accepted.length);
    const addedUrls: string[] = [];
    for (const file of accepted) {
      try {
        const uploaded = await uploadMediaFile(file, 'product', ownerId);
        sessionUploadedIds.current.add(uploaded.id);
        addedUrls.push(uploaded.url);
      } catch (err) {
        toast.error((err as Error).message || `Could not upload ${file.name}`);
      } finally {
        setUploadingCount((c) => Math.max(0, c - 1));
      }
    }
    if (addedUrls.length > 0) {
      onUrlsChange([...urls, ...addedUrls].slice(0, maxFiles));
    }
  }

  function removeSavedUrl(index: number) {
    const target = urls[index];
    onUrlsChange(urls.filter((_, i) => i !== index));
    if (!target) return;
    const assetId = extractMediaAssetId(target);
    if (assetId && sessionUploadedIds.current.has(assetId)) {
      sessionUploadedIds.current.delete(assetId);
      void fetch(`/api/storefront/media/${encodeURIComponent(assetId)}`, { method: 'DELETE' }).catch(() => {});
    }
  }

  function moveUrl(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= urls.length) return;
    const next = urls.slice();
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item!);
    onUrlsChange(next);
  }

  function removeQueued(index: number) {
    onQueuedFilesChange?.(queuedFiles.filter((_, i) => i !== index));
  }

  return (
    <div className="space-y-2.5">
      <div
        onDragOver={(event) => {
          if (disabled || remaining <= 0) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (disabled || remaining <= 0) return;
          void handleFiles(event.dataTransfer.files);
        }}
        className={`flex flex-wrap items-center gap-2.5 rounded-lg border border-dashed p-2.5 transition ${
          dragging ? 'border-primary bg-primary/5' : 'border-border bg-background/60'
        }`}
      >
        {urls.map((src, index) => (
          <div
            key={`${index}-${src.slice(-16)}`}
            className="group relative h-16 w-16 shrink-0 overflow-hidden rounded-md border bg-muted"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt="" className="h-full w-full object-cover" />
            {index === 0 ? (
              <span className="absolute bottom-0.5 left-0.5 rounded bg-black/70 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white">
                Main
              </span>
            ) : null}
            <div className="absolute inset-x-0 top-0 flex items-center justify-between bg-black/55 px-0.5 py-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
              <div className="flex items-center gap-0.5">
                {index > 0 ? (
                  <button
                    type="button"
                    aria-label="Move image left"
                    onClick={() => moveUrl(index, -1)}
                    className="rounded p-0.5 text-white hover:bg-white/20"
                  >
                    <ArrowLeft className="h-3 w-3" />
                  </button>
                ) : null}
                {index < urls.length - 1 ? (
                  <button
                    type="button"
                    aria-label="Move image right"
                    onClick={() => moveUrl(index, 1)}
                    className="rounded p-0.5 text-white hover:bg-white/20"
                  >
                    <ArrowRight className="h-3 w-3" />
                  </button>
                ) : null}
              </div>
              <button
                type="button"
                aria-label="Remove image"
                onClick={() => removeSavedUrl(index)}
                className="rounded p-0.5 text-white hover:bg-rose-500/80"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          </div>
        ))}

        {previews.map((item, index) => (
          <div
            key={`${item.file.name}-${index}`}
            className="group relative h-16 w-16 shrink-0 overflow-hidden rounded-md border border-primary/40 bg-muted"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={item.previewUrl} alt="" className="h-full w-full object-cover" />
            <span className="absolute bottom-0.5 left-0.5 rounded bg-primary/85 px-1 py-0.5 text-[9px] font-semibold uppercase text-primary-foreground">
              Queued
            </span>
            <button
              type="button"
              aria-label="Remove queued image"
              onClick={() => removeQueued(index)}
              className="absolute right-0.5 top-0.5 rounded bg-black/70 p-0.5 text-white hover:bg-rose-600"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        ))}

        {remaining > 0 ? (
          <button
            type="button"
            disabled={disabled || uploadingCount > 0}
            onClick={() => inputRef.current?.click()}
            className={`flex ${
              compact ? 'h-16 px-3' : 'h-16 min-w-[8.5rem] flex-1 px-3'
            } cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-muted-foreground/30 text-xs font-medium text-muted-foreground transition hover:border-primary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50`}
          >
            {uploadingCount > 0 ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Uploading…
              </>
            ) : totalCount === 0 ? (
              <>
                <UploadCloud className="h-4 w-4 shrink-0" />
                <span>Drop or upload photos</span>
              </>
            ) : (
              <>
                <ImagePlus className="h-4 w-4 shrink-0" />
                <span>Add ({totalCount}/{maxFiles})</span>
              </>
            )}
          </button>
        ) : null}

        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={(event) => {
            if (event.target.files) void handleFiles(event.target.files);
            event.target.value = '';
          }}
        />
      </div>
      <p className="text-[11px] text-muted-foreground">
        Up to {maxFiles} photos (PNG, JPEG, WebP, or GIF, max 5 MB each) stored in the media server.
      </p>
    </div>
  );
}
