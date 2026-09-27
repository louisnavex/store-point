// Authenticated attachment delivery.
//
// Every request is re-authorised against the database: the caller must be an
// active member of the store that owns the file, and — for direct conversations
// — an actual participant. Direct message access is delegated to the repo,
// which already enforces both rules, so non-participants get a 404, not a leak.

import { NextResponse } from 'next/server';
import { getOptionalUser, isRootUser } from '@/lib/auth/guards';
import { membershipsRepo } from '@/lib/db/repositories/memberships.repo';
import { messagingRepo } from '@/lib/db/repositories/messaging.repo';
import { can, Permission, rolesOf } from '@/lib/rbac';
import { isInlineRenderable, readAttachmentBytes, safeFileName } from '@/lib/messaging/attachments';
import type { Role } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getOptionalUser();
  const storeId = session?.activeStoreId;
  if (!session || !session.userId || !storeId) {
    return new NextResponse('Unauthorized', { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  const membership = membershipsRepo.activeRole(session.userId, storeId);
  const root = await isRootUser(session);
  if (!membership && !root) {
    return new NextResponse('Unauthorized', { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  const roles: Role[] = root ? ['ROOT_ADMIN'] : rolesOf(membership);
  if (!can(roles, Permission.MessagingRead)) {
    return new NextResponse('Forbidden', { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }

  const { id } = await params;
  const attachment = messagingRepo.attachmentById(storeId, id);
  if (!attachment) return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

  // byIdMessage returns undefined when the message is deleted or the caller is
  // not a participant of a direct conversation.
  const message = messagingRepo.byIdMessage(storeId, attachment.messageId, session.userId);
  if (!message) return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

  const bytes = readAttachmentBytes(attachment.storageKey);
  if (!bytes) return new NextResponse('File missing', { status: 404, headers: { 'Cache-Control': 'no-store' } });

  const download = new URL(request.url).searchParams.get('download') === '1';
  const inline = !download && isInlineRenderable(attachment.kind, attachment.mimeType);
  const filename = safeFileName(attachment.fileName);
  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': inline ? attachment.mimeType : 'application/octet-stream',
      'Content-Length': String(bytes.byteLength),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      // Never let a mislabelled upload be sniffed into an executable type.
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600, no-transform',
    },
  });
}
