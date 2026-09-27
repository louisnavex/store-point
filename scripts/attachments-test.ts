/**
 * Isolated unit/smoke tests for the messaging attachment rules and storage.
 *
 * Covers the pure media rules (classification, limits, inline policy, MIME
 * fallbacks), the filesystem layer (path-traversal guard, write/read/delete
 * round-trip), and the orphan sweep. No database is touched — the sweep takes
 * its referenced-key set as an argument — so this runs fast and hermetically.
 */

import fs from 'node:fs';
import path from 'node:path';

const uploadDir = path.resolve(process.cwd(), './data/attachments-test-uploads');
process.env.UPLOAD_DIR = uploadDir;
process.env.SESSION_PASSWORD = process.env.SESSION_PASSWORD ?? '12345678901234567890123456789012';
try { fs.rmSync(uploadDir, { recursive: true, force: true }); } catch { /* already absent */ }

import {
  ATTACHMENT_LIMITS,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_AUDIO_DURATION_MS,
  classifyAttachment,
  fileExtension,
  formatBytes,
  formatDuration,
  isInlineRenderable,
  validateAttachment,
} from '../src/lib/messaging/media-kind';
import {
  deleteAttachmentBytes,
  listStoredAttachmentFiles,
  readAttachmentBytes,
  resolveStoragePath,
  safeFileName,
  sweepOrphanedAttachments,
  writeAttachmentBytes,
} from '../src/lib/messaging/attachments';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function expectThrows(fn: () => unknown, message: string) {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  assert(threw, message);
}

function testRules() {
  // ---- fileExtension -----------------------------------------------------
  assert(fileExtension('photo.PNG') === 'png', 'extension lookup should be lower-cased');
  assert(fileExtension('archive.tar.gz') === 'gz', 'only the final extension counts');
  assert(fileExtension('README') === '', 'extension-less names resolve to empty');
  assert(fileExtension('.gitignore') === '', 'dotfiles have no extension');
  assert(fileExtension('C:\\photos\\shelf.JPEG') === 'jpeg', 'windows separators are handled');

  // ---- classifyAttachment ------------------------------------------------
  assert(classifyAttachment('image/png', 'x.png') === 'image', 'raster images classify as image');
  assert(classifyAttachment('image/svg+xml', 'x.svg') === 'image', 'svg keeps its image bucket (download-only)');
  assert(classifyAttachment('application/pdf', 'report.pdf') === 'document', 'pdfs classify as documents');
  assert(classifyAttachment('', 'photo.JPEG') === 'image', 'empty MIME falls back to the extension');
  assert(classifyAttachment('', 'clip.mp4') === 'video', 'video extension fallback');
  assert(classifyAttachment('', 'song.MP3') === 'audio', 'audio extension fallback');
  assert(classifyAttachment('', 'notes') === 'document', 'unknown types default to document');

  // ---- isInlineRenderable ------------------------------------------------
  assert(isInlineRenderable('image', 'image/png'), 'raster images render inline');
  assert(!isInlineRenderable('image', 'image/svg+xml'), 'svg must never render inline');
  assert(!isInlineRenderable('document', 'application/pdf'), 'documents are always downloads');
  assert(isInlineRenderable('audio', 'audio/webm'), 'audio renders inline');
  assert(isInlineRenderable('video', 'video/mp4'), 'video renders inline');
  assert(isInlineRenderable('video', 'application/octet-stream'), 'untyped video streams inline');

  // ---- validateAttachment ------------------------------------------------
  assert(
    validateAttachment({ mimeType: 'application/x-msdownload', fileName: 'virus.exe', byteSize: 10 }).ok === false,
    'executables are rejected',
  );
  assert(
    validateAttachment({ mimeType: 'image/png', fileName: 'empty.png', byteSize: 0 }).ok === false,
    'empty files are rejected',
  );
  const oversized = validateAttachment({
    mimeType: 'image/png',
    fileName: 'huge.png',
    byteSize: ATTACHMENT_LIMITS.image + 1,
  });
  assert(oversized.ok === false, 'per-kind size caps are enforced');
  const valid = validateAttachment({ mimeType: 'image/png', fileName: 'ok.png', byteSize: 2048 });
  assert(valid.ok === true && valid.kind === 'image', 'valid uploads report their kind');
  assert(MAX_ATTACHMENTS_PER_MESSAGE === 6, 'per-message attachment cap is stable');
  assert(MAX_AUDIO_DURATION_MS === 10 * 60 * 1000, 'voice notes are capped at ten minutes');
  assert(ATTACHMENT_LIMITS.document === 20 * 1024 * 1024, 'document cap is stable');

  // ---- formatters --------------------------------------------------------
  assert(formatBytes(0) === '0 B', 'bytes formatting');
  assert(formatBytes(512) === '512 B', 'sub-kilobyte formatting');
  assert(formatBytes(2048) === '2.0 KB', 'kilobyte formatting');
  assert(formatBytes(15 * 1024) === '15 KB', 'large kilobyte formatting drops the decimal');
  assert(formatBytes(2 * 1024 * 1024) === '2.0 MB', 'megabyte formatting');
  assert(formatBytes(12 * 1024 * 1024) === '12 MB', 'large megabyte formatting drops the decimal');
  assert(formatDuration(0) === '0:00', 'zero duration');
  assert(formatDuration(65000) === '1:05', 'minute/second formatting');
  assert(formatDuration(600000) === '10:00', 'ten minute duration');
  assert(formatDuration(-1) === '0:00', 'negative durations clamp to zero');
}

function testStorageGuards() {
  // Path traversal must never escape the upload root.
  expectThrows(() => resolveStoragePath('../escape'), 'parent traversal is rejected');
  expectThrows(() => resolveStoragePath('store/../../escape'), 'nested traversal is rejected');
  expectThrows(() => resolveStoragePath('/etc/passwd'), 'absolute keys are rejected');

  const resolved = resolveStoragePath('store-1/attachment-1');
  assert(resolved.startsWith(uploadDir + path.sep), 'valid keys resolve inside the upload root');

  assert(safeFileName('a"b\\c\nd') === 'a_b_c_d', 'header-breaking characters are neutralised');
  assert(safeFileName('') === 'file', 'empty file names fall back');
  assert(safeFileName('x'.repeat(300)).length === 200, 'file names are length-capped');

  // Write → read → delete round-trip.
  const bytes = Buffer.from('hello-attachment');
  const key = writeAttachmentBytes('store-1', 'attachment-1', bytes);
  assert(key === 'store-1/attachment-1', 'storage keys are derived from ids only');
  assert(readAttachmentBytes(key)?.toString() === 'hello-attachment', 'bytes round-trip from storage');
  assert(readAttachmentBytes('store-1/missing') === undefined, 'missing files resolve to undefined');
  assert(listStoredAttachmentFiles().some((file) => file.storageKey === key), 'stored files are listable');

  deleteAttachmentBytes(key);
  assert(readAttachmentBytes(key) === undefined, 'deleted bytes are gone');
  deleteAttachmentBytes('store-1/missing'); // must not throw on an already-absent file
}

function testSweep() {
  const referencedKey = writeAttachmentBytes('store-live', 'attachment-live', Buffer.from('keep me'));
  const orphanKey = writeAttachmentBytes('store-dead', 'attachment-dead', Buffer.from('delete me'));
  const otherOrphanKey = writeAttachmentBytes('store-also-dead', 'attachment-lost', Buffer.from('delete me too'));
  // A temp file left behind by an interrupted write.
  const tmpPath = path.join(uploadDir, 'store-dead', 'attachment-dead.tmp-999-1');
  fs.writeFileSync(tmpPath, 'partial');

  const report = sweepOrphanedAttachments(new Set([referencedKey]), { tmpMaxAgeMs: 0 });

  assert(fs.existsSync(resolveStoragePath(referencedKey)), 'referenced files survive the sweep');
  assert(readAttachmentBytes(orphanKey) === undefined, 'orphaned files are deleted');
  assert(readAttachmentBytes(otherOrphanKey) === undefined, 'orphans in other store directories are deleted');
  assert(!fs.existsSync(tmpPath), 'abandoned temp files are reclaimed');
  assert(report.deleted === 2, `expected 2 orphans deleted, got ${report.deleted}`);
  assert(report.tmpDeleted === 1, `expected 1 temp file deleted, got ${report.tmpDeleted}`);
  assert(report.bytesFreed > 0, 'the sweep reports reclaimed bytes');
  assert(!fs.existsSync(path.join(uploadDir, 'store-dead')), 'empty store directories are removed');
  assert(fs.existsSync(path.join(uploadDir, 'store-live')), 'directories with live files are kept');

  // A second sweep is a no-op once the debris is gone.
  const second = sweepOrphanedAttachments(new Set([referencedKey]));
  assert(second.deleted === 0 && second.tmpDeleted === 0, 'the sweep is idempotent');
  assert(second.scanned === 1, 'only the referenced file remains on disk');
}

function main() {
  testRules();
  testStorageGuards();
  testSweep();
  console.log('✓ attachment rules + storage smoke test passed');
}

try {
  main();
} catch (error) {
  console.error('✗ attachment rules + storage smoke test failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  try { fs.rmSync(uploadDir, { recursive: true, force: true }); } catch { /* already absent */ }
}
