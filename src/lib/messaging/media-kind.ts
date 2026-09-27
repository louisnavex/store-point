// Client-safe attachment rules.
//
// This module is imported by both the browser composer and the server action,
// so it must stay free of Node-only imports. The filesystem side lives in
// `./attachments` (server-only).

import type { AttachmentKind } from '@/lib/types';

/** Per-kind hard caps. */
export const ATTACHMENT_LIMITS: Record<AttachmentKind, number> = {
  image: 10 * 1024 * 1024, // 10 MB
  audio: 16 * 1024 * 1024, // 16 MB voice notes
  video: 40 * 1024 * 1024, // 40 MB
  document: 20 * 1024 * 1024, // 20 MB
};

/** Cap on a single message's combined payload. */
export const ATTACHMENT_TOTAL_LIMIT = 48 * 1024 * 1024;

/** How many files one message may carry at once. */
export const MAX_ATTACHMENTS_PER_MESSAGE = 6;

/** Longest voice note we accept. */
export const MAX_AUDIO_DURATION_MS = 10 * 60 * 1000;

export const RASTER_IMAGE_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
]);

// Uploads we refuse outright regardless of size.
export const BLOCKED_EXTENSIONS = new Set([
  'exe', 'dll', 'com', 'bat', 'cmd', 'msi', 'scr', 'pif', 'cpl', 'jar',
  'sh', 'bash', 'zsh', 'ps1', 'psm1', 'vbs', 'vb', 'wsf', 'app', 'apk', 'deb', 'rpm',
]);

export function fileExtension(fileName: string): string {
  const base = (fileName || '').split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/** Classify a file into one of our four rendering buckets. */
export function classifyAttachment(mimeType: string, fileName: string): AttachmentKind {
  const mime = (mimeType || '').toLowerCase();
  if (mime.startsWith('image/')) return mime === 'image/svg+xml' || RASTER_IMAGE_MIME.has(mime) ? 'image' : 'document';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  // Browsers occasionally send an empty MIME type for recordings; fall back to
  // the extension so voice notes and photos still land in the right bucket.
  const ext = fileExtension(fileName);
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp'].includes(ext)) return 'image';
  if (['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'webm', 'opus', 'flac'].includes(ext)) return 'audio';
  if (['mp4', 'mov', 'm4v', 'ogv', 'mkv'].includes(ext)) return 'video';
  return 'document';
}

/**
 * Only these can be rendered inline by the browser. Everything else — notably
 * SVG (script-capable) and all documents — is forced to a download disposition
 * and served with `nosniff` so a malicious file cannot execute as HTML.
 */
export function isInlineRenderable(kind: AttachmentKind, mimeType: string): boolean {
  const mime = (mimeType || '').toLowerCase();
  if (kind === 'image') return RASTER_IMAGE_MIME.has(mime);
  if (kind === 'video') return mime.startsWith('video/') || mime === 'application/octet-stream';
  if (kind === 'audio') return mime.startsWith('audio/') || mime === 'application/octet-stream';
  return false;
}

export interface AttachmentValidation {
  ok: true;
  kind: AttachmentKind;
}
export interface AttachmentValidationError {
  ok: false;
  error: string;
}

/**
 * Validate a candidate upload before any bytes touch disk. Returns the resolved
 * kind on success so callers can enforce per-kind caps.
 */
export function validateAttachment(input: {
  mimeType: string;
  fileName: string;
  byteSize: number;
}): AttachmentValidation | AttachmentValidationError {
  const ext = fileExtension(input.fileName);
  if (ext && BLOCKED_EXTENSIONS.has(ext)) {
    return { ok: false, error: `Files of type “.${ext}” are not allowed.` };
  }
  if (input.byteSize <= 0) return { ok: false, error: 'That file is empty.' };
  const kind = classifyAttachment(input.mimeType, input.fileName);
  if (input.byteSize > ATTACHMENT_LIMITS[kind]) {
    return {
      ok: false,
      error: `“${input.fileName}” exceeds the ${Math.round(ATTACHMENT_LIMITS[kind] / (1024 * 1024))} MB limit for ${kind} files.`,
    };
  }
  return { ok: true, kind };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
