/**
 * One-shot orphaned-attachment sweep. Run with `npm run attachments:gc`.
 *
 * Deletes files under `UPLOAD_DIR` that no live database row references — the
 * debris left by a crash mid-upload, a removed attachment, or a deleted
 * message — and reclaims abandoned temp files. Safe to run at any time; the
 * same logic also runs periodically inside the sync worker.
 */

import fs from 'node:fs';
import path from 'node:path';

// Load .env manually (no dotenv dep), same as the other scripts.
const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+)\s*$/i);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

import { closeDB, getDB } from '../src/lib/db/sqlite';
import { messagingRepo } from '../src/lib/db/repositories/messaging.repo';
import { mediaRepo } from '../src/lib/db/repositories/media.repo';
import { formatBytes, sweepOrphanedAttachments } from '../src/lib/messaging/attachments';

function main() {
  getDB();
  const referenced = new Set<string>([
    ...messagingRepo.referencedAttachmentStorageKeys(),
    ...mediaRepo.referencedStorageKeys(),
  ]);
  const report = sweepOrphanedAttachments(referenced);
  console.log(
    `[attachments-gc] scanned ${report.scanned} file(s) · referenced ${referenced.size} · deleted ` +
      `${report.deleted} orphaned + ${report.tmpDeleted} temp · reclaimed ${formatBytes(report.bytesFreed)}`,
  );
}

try {
  main();
} catch (error) {
  console.error('✗ attachments-gc failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  closeDB();
}
