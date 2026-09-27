'use client';

// Rich message rendering + composer helpers.
//
// Keeps all media UI in one place so the messaging workspace stays readable:
// image galleries with a lightbox, an inline audio player with speed control,
// video playback, document cards, and a MediaRecorder-based voice-note hook.

import * as React from 'react';
import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  File as FileIcon,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Gauge,
  Mic,
  Pause,
  Play,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AttachmentKind } from '@/lib/types';
import { classifyAttachment, formatBytes, formatDuration, fileExtension } from '@/lib/messaging/media-kind';

export interface AttachmentView {
  id: string;
  kind: AttachmentKind;
  mimeType: string;
  fileName: string;
  byteSize: number;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  url: string;
  downloadUrl: string;
}

export function MessageAttachments({
  attachments,
  canModerate,
  onDelete,
}: {
  attachments: AttachmentView[];
  canModerate?: boolean;
  onDelete?: (attachmentId: string) => void;
}) {
  if (attachments.length === 0) return null;
  const images = attachments.filter((item) => item.kind === 'image');
  const rest = attachments.filter((item) => item.kind !== 'image');
  return (
    <div className="mt-2 space-y-2">
      {images.length > 0 && <ImageGallery images={images} onDelete={canModerate ? onDelete : undefined} />}
      {rest.map((attachment) => (
        <AttachmentItem key={attachment.id} attachment={attachment} onDelete={canModerate ? onDelete : undefined} />
      ))}
    </div>
  );
}

function AttachmentItem({ attachment, onDelete }: { attachment: AttachmentView; onDelete?: (id: string) => void }) {
  return (
    <div className="relative">
      {attachment.kind === 'audio' && <AudioMessage attachment={attachment} />}
      {attachment.kind === 'video' && <VideoMessage attachment={attachment} />}
      {attachment.kind === 'document' && <DocumentCard attachment={attachment} />}
      {onDelete && (
        <button
          type="button"
          onClick={() => onDelete(attachment.id)}
          className="absolute right-1 top-1 rounded-full bg-background/80 p-1 text-muted-foreground shadow-sm transition-colors hover:bg-destructive/10 hover:text-destructive"
          aria-label={`Remove ${attachment.fileName}`}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

/* ------------------------------- images ---------------------------------- */

function ImageGallery({ images, onDelete }: { images: AttachmentView[]; onDelete?: (id: string) => void }) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const gridClass = images.length === 1
    ? 'grid-cols-1'
    : images.length === 2
      ? 'grid-cols-2'
      : 'grid-cols-2 sm:grid-cols-3';
  return (
    <>
      <div className={cn('grid max-w-md gap-1.5', gridClass)}>
        {images.map((image, index) => (
          <div key={image.id} className="group relative">
            <button
              type="button"
              onClick={() => setOpenIndex(index)}
              className="block w-full overflow-hidden rounded-lg border bg-muted"
              aria-label={`Open ${image.fileName}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={image.url}
                alt={image.fileName}
                loading="lazy"
                className={cn('w-full object-cover transition-transform group-hover:scale-[1.02]', images.length === 1 ? 'max-h-80' : 'h-36 sm:h-40')}
              />
            </button>
            {onDelete && (
              <button
                type="button"
                onClick={() => onDelete(image.id)}
                className="absolute right-1.5 top-1.5 rounded-full bg-background/85 p-1 text-muted-foreground shadow-sm transition-colors hover:bg-destructive/10 hover:text-destructive"
                aria-label={`Remove ${image.fileName}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-medium text-white opacity-0 transition-opacity group-hover:opacity-100">
              {formatBytes(image.byteSize)}
            </span>
          </div>
        ))}
      </div>
      {openIndex !== null && (
        <Lightbox
          images={images}
          index={openIndex}
          onClose={() => setOpenIndex(null)}
          onNavigate={(next) => setOpenIndex((next + images.length) % images.length)}
        />
      )}
    </>
  );
}

function Lightbox({ images, index, onClose, onNavigate }: { images: AttachmentView[]; index: number; onClose: () => void; onNavigate: (index: number) => void }) {
  const current = images[index];
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowRight') onNavigate(index + 1);
      if (event.key === 'ArrowLeft') onNavigate(index - 1);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, onClose, onNavigate]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="absolute left-0 right-0 top-0 flex items-center justify-between p-4 text-white">
        <span className="truncate text-sm font-medium">{current.fileName}</span>
        <div className="flex items-center gap-2">
          <a href={current.downloadUrl} className="rounded-full bg-white/15 p-2 hover:bg-white/25" aria-label="Download image" onClick={(event) => event.stopPropagation()}>
            <Download className="h-4 w-4" />
          </a>
          <button type="button" onClick={onClose} className="rounded-full bg-white/15 p-2 hover:bg-white/25" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      {images.length > 1 && (
        <>
          <button type="button" onClick={(event) => { event.stopPropagation(); onNavigate(index - 1); }} className="absolute left-3 rounded-full bg-white/15 p-2 text-white hover:bg-white/25" aria-label="Previous image">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button type="button" onClick={(event) => { event.stopPropagation(); onNavigate(index + 1); }} className="absolute right-3 rounded-full bg-white/15 p-2 text-white hover:bg-white/25" aria-label="Next image">
            <ChevronRight className="h-5 w-5" />
          </button>
        </>
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={current.url} alt={current.fileName} className="max-h-[85vh] max-w-[92vw] rounded-lg object-contain" onClick={(event) => event.stopPropagation()} />
      <span className="absolute bottom-4 rounded-full bg-black/60 px-3 py-1 text-xs text-white">{index + 1} / {images.length}</span>
    </div>
  );
}

/* -------------------------------- audio ---------------------------------- */

// Deterministic pseudo-waveform so every voice note gets a stable shape.
const WAVE_BARS = [6, 12, 9, 16, 7, 14, 10, 18, 8, 13, 6, 15, 11, 17, 9, 12, 7, 14, 10, 16, 8, 13, 9, 15, 6, 12, 10, 14];

function AudioMessage({ attachment }: { attachment: AttachmentView }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [knownDuration, setKnownDuration] = useState((attachment.durationMs ?? 0) / 1000);
  const [rate, setRate] = useState(1);
  const isVoiceNote = attachment.durationMs !== null;

  const duration = knownDuration > 0 ? knownDuration : 0;
  const progress = duration > 0 ? Math.min(1, current / duration) : 0;

  function toggle() {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
    } else {
      void el.play();
    }
  }

  function cycleRate() {
    const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1;
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  }

  return (
    <div className="flex w-full max-w-sm items-center gap-3 rounded-xl border bg-muted/30 px-3 py-2">
      <button
        type="button"
        onClick={toggle}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
        aria-label={playing ? 'Pause voice note' : 'Play voice note'}
      >
        {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[11px] font-medium text-muted-foreground">
          {isVoiceNote && <Mic className="h-3 w-3" />}
          <span>{isVoiceNote ? 'Voice note' : attachment.fileName}</span>
          <span className="ml-auto tabular-nums">{formatDuration(current * 1000)}{duration > 0 ? ` / ${formatDuration(duration * 1000)}` : ''}</span>
        </div>
        <div className="mt-1.5 flex h-6 items-end gap-[2px]" aria-hidden="true">
          {WAVE_BARS.map((height, index) => (
            <span
              key={index}
              className={cn('w-[3px] rounded-full transition-colors', index / WAVE_BARS.length <= progress ? 'bg-primary' : 'bg-muted-foreground/30')}
              style={{ height: `${height}px` }}
            />
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={duration > 0 ? duration : 0}
          step={0.01}
          value={current}
          onChange={(event) => {
            const value = Number(event.target.value);
            setCurrent(value);
            if (audioRef.current) audioRef.current.currentTime = value;
          }}
          className="mt-1 h-1 w-full cursor-pointer accent-primary"
          aria-label="Seek"
        />
      </div>
      <button
        type="button"
        onClick={cycleRate}
        className="flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted"
        aria-label="Playback speed"
      >
        <Gauge className="h-3 w-3" /> {rate}×
      </button>
      <a href={attachment.downloadUrl} className="shrink-0 text-muted-foreground hover:text-foreground" aria-label="Download audio">
        <Download className="h-4 w-4" />
      </a>
      <audio
        ref={audioRef}
        src={attachment.url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setCurrent(0); }}
        onLoadedMetadata={(event) => {
          const el = event.currentTarget;
          if (Number.isFinite(el.duration) && el.duration > 0) setKnownDuration(el.duration);
          el.playbackRate = rate;
        }}
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
      />
    </div>
  );
}

/* -------------------------------- video ---------------------------------- */

function VideoMessage({ attachment }: { attachment: AttachmentView }) {
  return (
    <div className="relative max-w-sm overflow-hidden rounded-xl border bg-black">
      <video src={attachment.url} controls preload="metadata" playsInline className="max-h-80 w-full" />
      <div className="absolute right-2 top-2 flex items-center gap-1 rounded-full bg-black/60 px-2 py-1 text-[10px] text-white">
        <span>{formatBytes(attachment.byteSize)}</span>
        <a href={attachment.downloadUrl} aria-label="Download video" className="hover:text-primary"><Download className="h-3 w-3" /></a>
      </div>
    </div>
  );
}

/* ------------------------------ documents -------------------------------- */

function documentIcon(fileName: string) {
  const ext = fileExtension(fileName);
  if (['pdf', 'doc', 'docx', 'rtf', 'txt', 'md'].includes(ext)) return FileText;
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return FileSpreadsheet;
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return FileArchive;
  return FileIcon;
}

export function DocumentCard({ attachment }: { attachment: AttachmentView }) {
  const Icon = documentIcon(attachment.fileName);
  return (
    <a
      href={attachment.downloadUrl}
      className="flex w-full max-w-sm items-center gap-3 rounded-xl border bg-muted/30 px-3 py-2.5 transition-colors hover:bg-muted/60"
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{attachment.fileName}</p>
        <p className="text-[11px] text-muted-foreground">{formatBytes(attachment.byteSize)}</p>
      </div>
      <Download className="h-4 w-4 shrink-0 text-muted-foreground" />
    </a>
  );
}

/* --------------------------- composer helpers ---------------------------- */

export interface PendingAttachment {
  key: string;
  file: File;
  kind: AttachmentKind;
  previewUrl: string | null;
  durationMs: number | null;
  /** Pixel dimensions, captured once for images; null for every other kind. */
  width: number | null;
  height: number | null;
}

function newKey(): string {
  return `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Turn a picked file into a previewable pending attachment. */
export function createPendingAttachment(file: File, durationMs?: number | null): PendingAttachment {
  const kind = classifyAttachment(file.type, file.name);
  return {
    key: newKey(),
    file,
    kind,
    previewUrl: kind === 'image' && typeof URL !== 'undefined' ? URL.createObjectURL(file) : null,
    durationMs: durationMs ?? null,
    width: null,
    height: null,
  };
}

/**
 * Read an image's intrinsic pixel size in the browser. Prefers
 * `createImageBitmap` (no layout, no object URL) and falls back to a one-shot
 * `<img>`. Resolves to null for anything the browser cannot decode, so an
 * exotic-but-valid upload never blocks the composer.
 */
export async function readImageDimensions(file: File): Promise<{ width: number; height: number } | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close?.();
      if (size.width > 0 && size.height > 0) return size;
    } catch {
      // Fall through to the <img> path (older Safari, odd formats).
    }
  }
  if (typeof Image === 'undefined' || typeof URL === 'undefined') return null;
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    const finish = (size: { width: number; height: number } | null) => {
      URL.revokeObjectURL(url);
      resolve(size);
    };
    image.onload = () => finish(image.naturalWidth > 0 && image.naturalHeight > 0
      ? { width: image.naturalWidth, height: image.naturalHeight }
      : null);
    image.onerror = () => finish(null);
    image.src = url;
  });
}

export function revokePendingAttachment(item: PendingAttachment) {
  if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
}

export function PendingAttachmentList({ items, onRemove }: { items: PendingAttachment[]; onRemove: (key: string) => void }) {
  if (items.length === 0) return null;
  return (
    <div className="mb-2 flex flex-wrap gap-2">
      {items.map((item) => (
        <div key={item.key} className="group relative flex items-center gap-2 rounded-lg border bg-background px-2 py-1.5 pr-3">
          {item.previewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.previewUrl} alt={item.file.name} className="h-9 w-9 rounded object-cover" />
          ) : (
            <div className="flex h-9 w-9 items-center justify-center rounded bg-muted text-muted-foreground">
              {item.kind === 'audio' ? <Mic className="h-4 w-4" /> : item.kind === 'video' ? <Play className="h-4 w-4" /> : <FileIcon className="h-4 w-4" />}
            </div>
          )}
          <div className="min-w-0">
            <p className="max-w-[11rem] truncate text-xs font-medium">{item.kind === 'audio' ? 'Voice note' : item.file.name}</p>
            <p className="text-[10px] text-muted-foreground">
              {item.durationMs ? formatDuration(item.durationMs) : formatBytes(item.file.size)}
              {item.width && item.height ? ` · ${item.width}×${item.height}` : ''}
            </p>
          </div>
          <button type="button" onClick={() => onRemove(item.key)} className="ml-1 rounded p-0.5 text-muted-foreground hover:text-destructive" aria-label="Remove attachment">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------ upload state ----------------------------- */

/**
 * In-flight feedback for media posts. Server actions do not expose byte-level
 * upload events, so this stays an honest indeterminate indicator labelled with
 * exactly how much is being sent.
 */
export function UploadProgress({ count, totalBytes }: { count: number; totalBytes: number }) {
  return (
    <div className="mb-2 flex items-center gap-3 rounded-md border bg-background px-3 py-2" role="status" aria-live="polite">
      <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
        <span className="block h-full w-full animate-pulse rounded-full bg-primary" />
      </div>
      <span className="shrink-0 text-xs text-muted-foreground">
        Uploading {count} file{count === 1 ? '' : 's'}{totalBytes > 0 ? ` · ${formatBytes(totalBytes)}` : ''}…
      </span>
    </div>
  );
}

/* ----------------------------- voice recorder ---------------------------- */

function pickAudioMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return candidates.find((type) => {
    try {
      return MediaRecorder.isTypeSupported(type);
    } catch {
      return false;
    }
  });
}

function audioExtension(mime: string): string {
  if (mime.includes('mp4')) return 'm4a';
  if (mime.includes('ogg')) return 'ogg';
  return 'webm';
}

export function useVoiceRecorder() {
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtRef = useRef(0);

  function stopStream() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  async function start() {
    setError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mime = pickAudioMime();
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.start();
      startedAtRef.current = Date.now();
      setElapsedMs(0);
      timerRef.current = setInterval(() => setElapsedMs(Date.now() - startedAtRef.current), 200);
      recorderRef.current = recorder;
      setRecording(true);
    } catch {
      setError('Microphone permission was denied.');
    }
  }

  function cancel() {
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      try { recorder.stop(); } catch { /* already stopped */ }
    }
    chunksRef.current = [];
    stopStream();
    setRecording(false);
    setElapsedMs(0);
  }

  async function stop(): Promise<PendingAttachment | null> {
    const recorder = recorderRef.current;
    if (!recorder) return null;
    const durationMs = Date.now() - startedAtRef.current;
    const blob = await new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' }));
      try {
        recorder.stop();
      } catch {
        resolve(new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' }));
      }
    });
    recorderRef.current = null;
    stopStream();
    setRecording(false);
    setElapsedMs(0);
    if (!blob.size) {
      setError('The recording was empty.');
      return null;
    }
    const mime = blob.type || 'audio/webm';
    const file = new File([blob], `voice-note-${Date.now()}.${audioExtension(mime)}`, { type: mime });
    return createPendingAttachment(file, durationMs);
  }

  useEffect(() => () => cancel(), []); // eslint-disable-line react-hooks/exhaustive-deps

  return { recording, elapsedMs, error, start, stop, cancel };
}

export function RecordingIndicator({ elapsedMs, onStop, onCancel }: { elapsedMs: number; onStop: () => void; onCancel: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2">
      <span className="flex h-2.5 w-2.5 animate-pulse rounded-full bg-destructive" />
      <span className="text-sm font-medium tabular-nums text-destructive">Recording {formatDuration(elapsedMs)}</span>
      <span className="text-[11px] text-muted-foreground">Speak now — up to 10 minutes.</span>
      <div className="ml-auto flex items-center gap-1.5">
        <button type="button" onClick={onCancel} className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted" aria-label="Cancel recording">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
        <button type="button" onClick={onStop} className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90">
          <Square className="h-3 w-3" /> Stop
        </button>
      </div>
    </div>
  );
}
