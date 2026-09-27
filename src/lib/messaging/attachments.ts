// Message attachment storage (server-only).
//
// Bytes are written to the local filesystem (a persistent volume in prod) and
// streamed back through an authenticated API route. Only metadata rows go into
// SQLite / the outbox, so the database and Mongo sync stay lightweight.
//
// All path building is derived from IDs we generate server-side (UUID v7), so
// user-controlled file names never influence the on-disk path. File names are
// kept as metadata only and sanitised before being echoed in HTTP headers.
//
// Pure classification/limits/validation live in `./media-kind` so the browser
// composer can share them; they are re-exported here for server callers.

import fs from 'node:fs';
import path from 'node:path';
import { env } from '@/env';

export {
  ATTACHMENT_LIMITS,
  ATTACHMENT_TOTAL_LIMIT,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_AUDIO_DURATION_MS,
  RASTER_IMAGE_MIME,
  BLOCKED_EXTENSIONS,
  fileExtension,
  classifyAttachment,
  isInlineRenderable,
  validateAttachment,
  formatBytes,
  formatDuration,
} from './media-kind';
export type { AttachmentValidation, AttachmentValidationError } from './media-kind';

function uploadRoot(): string {
  return path.resolve(process.cwd(), env().UPLOAD_DIR);
}

/** Absolute path for a stored attachment. `storageKey` is `<storeId>/<id>`. */
export function resolveStoragePath(storageKey: string): string {
  const root = uploadRoot();
  const target = path.resolve(root, storageKey);
  // Defence in depth: a storage key must never escape the upload root.
  const rel = path.relative(root, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Invalid attachment storage key.');
  }
  return target;
}

/** Persist bytes and return the storage key to record on the row. */
export function writeAttachmentBytes(storeId: string, attachmentId: string, bytes: Buffer): string {
  const storageKey = `${storeId}/${attachmentId}`;
  const target = resolveStoragePath(storageKey);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // Write temp then rename so readers never observe a partial file.
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, bytes);
  fs.renameSync(tmp, target);
  return storageKey;
}

export function readAttachmentBytes(storageKey: string): Buffer | undefined {
  try {
    const target = resolveStoragePath(storageKey);
    if (!fs.existsSync(target)) return undefined;
    return fs.readFileSync(target);
  } catch {
    return undefined;
  }
}

export function deleteAttachmentBytes(storageKey: string): void {
  try {
    const target = resolveStoragePath(storageKey);
    fs.rmSync(target, { force: true });
  } catch {
    // Best-effort: metadata is the source of truth. A leftover orphan file is
    // harmless and can be swept later.
  }
}

/** Strip characters that could break a `Content-Disposition` header. */
export function safeFileName(fileName: string): string {
  return (fileName || 'file').replace(/[\r\n"\\]/g, '_').slice(0, 200) || 'file';
}

/* ------------------------------ orphan sweep ----------------------------- */
//
// Metadata is the source of truth. A file on disk whose row was never committed
// (a crash mid-upload), whose attachment was removed, or whose message was
// deleted is unreachable through the API and only wastes volume. The sweep
// reclaims those files. Callers pass the set of storage keys the database still
// references so this module stays free of any DB import.

interface StoredFile {
  /** `<storeId>/<attachmentId>` (or a leftover `<attachmentId>.tmp-…`). */
  storageKey: string;
  bytes: number;
}

/** Every regular file under the upload root, with its on-disk size. */
export function listStoredAttachmentFiles(): StoredFile[] {
  const root = uploadRoot();
  const files: StoredFile[] = [];
  let storeEntries: fs.Dirent[];
  try {
    storeEntries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const storeEntry of storeEntries) {
    if (!storeEntry.isDirectory()) continue;
    const storeDir = path.join(root, storeEntry.name);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(storeDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      let bytes = 0;
      try {
        bytes = fs.statSync(path.join(storeDir, entry.name)).size;
      } catch {
        // Racing deletion: report it with an unknown size so it still counts.
      }
      files.push({ storageKey: `${storeEntry.name}/${entry.name}`, bytes });
    }
  }
  return files;
}

interface SweepReport {
  /** Files examined. */
  scanned: number;
  /** Unreferenced files deleted. */
  deleted: number;
  /** Abandoned `.tmp-…` files deleted. */
  tmpDeleted: number;
  /** Total bytes reclaimed. */
  bytesFreed: number;
}

function isTempFile(storageKey: string): boolean {
  const name = storageKey.split('/').pop() ?? '';
  return name.includes('.tmp-');
}

/** Remove store directories that have become empty. Best-effort. */
function removeEmptyStoreDirs(root: string): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    try {
      if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
    } catch {
      // Another writer may have raced us; leave it for the next sweep.
    }
  }
}

/**
 * Reclaim disk bytes that no live database row points at. `referenced` is the
 * set of storage keys still in use; anything else under the upload root is
 * deleted. Abandoned temp files from an interrupted write are removed once they
 * are older than `tmpMaxAgeMs` so we never race an in-flight upload.
 */
export function sweepOrphanedAttachments(
  referenced: Set<string>,
  options?: { tmpMaxAgeMs?: number },
): SweepReport {
  const root = uploadRoot();
  const report: SweepReport = { scanned: 0, deleted: 0, tmpDeleted: 0, bytesFreed: 0 };
  const tmpMaxAgeMs = options?.tmpMaxAgeMs ?? 60 * 60 * 1000;
  const now = Date.now();

  for (const file of listStoredAttachmentFiles()) {
    report.scanned += 1;
    if (isTempFile(file.storageKey)) {
      let ageMs = Number.POSITIVE_INFINITY;
      try {
        // `Date.now()` is whole milliseconds while mtimeMs keeps a fractional
        // part, so a file written in the same millisecond can compute a
        // slightly "negative" age. Clamp to 0 so tmpMaxAgeMs: 0 still reclaims
        // it (production's 1h guard against in-flight uploads is unaffected).
        ageMs = Math.max(0, now - fs.statSync(resolveStoragePath(file.storageKey)).mtimeMs);
      } catch {
        // Missing already — nothing to reclaim.
      }
      if (ageMs < tmpMaxAgeMs) continue;
      deleteAttachmentBytes(file.storageKey);
      report.tmpDeleted += 1;
      report.bytesFreed += file.bytes;
      continue;
    }
    if (referenced.has(file.storageKey)) continue;
    deleteAttachmentBytes(file.storageKey);
    report.deleted += 1;
    report.bytesFreed += file.bytes;
  }

  removeEmptyStoreDirs(root);
  return report;
}
