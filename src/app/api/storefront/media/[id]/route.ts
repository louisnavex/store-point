// Public/authenticated media streaming & deletion route for product and
// storefront assets stored on the UPLOAD_DIR volume.

import { NextResponse } from 'next/server';
import { getOptionalUser, isRootUser } from '@/lib/auth/guards';
import { membershipsRepo } from '@/lib/db/repositories/memberships.repo';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { storefrontRepo } from '@/lib/db/repositories/storefront.repo';
import { ALLOWED_STOREFRONT_IMAGE_MIME, mediaRepo } from '@/lib/db/repositories/media.repo';
import { can, canAny, Permission, rolesOf } from '@/lib/rbac';
import { deleteAttachmentBytes, readAttachmentBytes, safeFileName } from '@/lib/messaging/attachments';
import type { Role } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const asset = mediaRepo.byId(id);
  if (!asset || !ALLOWED_STOREFRONT_IMAGE_MIME.has(asset.mimeType.toLowerCase())) {
    return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  const storefront = storefrontRepo.byStoreId(asset.storeId);
  let isPublic = storefront?.status === 'live';

  if (asset.ownerType === 'product') {
    const product = productsRepo.byId(asset.storeId, asset.ownerId);
    if (!product) {
      return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    isPublic = isPublic && product.active === 1 && product.onlinePublished === 1;
  }

  if (!isPublic) {
    const session = await getOptionalUser();
    if (!session || !session.userId) {
      return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    const root = await isRootUser(session);
    const membership = membershipsRepo.activeRole(session.userId, asset.storeId);
    if (!root && !membership) {
      return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
  }

  const bytes = readAttachmentBytes(asset.storageKey);
  if (!bytes) {
    return new NextResponse('File missing', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  const filename = safeFileName(asset.fileName);
  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': asset.mimeType,
      'Content-Length': String(bytes.byteLength),
      'Content-Disposition': `inline; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': isPublic
        ? 'public, max-age=86400, stale-while-revalidate=604800, no-transform'
        : 'private, no-store',
    },
  });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getOptionalUser();
  const storeId = session?.activeStoreId;
  if (!session || !session.userId || !storeId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const membership = membershipsRepo.activeRole(session.userId, storeId);
  const root = await isRootUser(session);
  if (!membership && !root) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const roles: Role[] = root ? ['ROOT_ADMIN'] : rolesOf(membership);
  const { id } = await params;
  const target = mediaRepo.byIdForStore(storeId, id);
  if (!target) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const allowed =
    target.ownerType === 'product'
      ? canAny(roles, [Permission.ProductsWrite, Permission.StorefrontProductsManage, Permission.StorefrontManage])
      : can(roles, Permission.StorefrontManage);
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const removed = mediaRepo.softDelete(storeId, id);
  if (!removed) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  deleteAttachmentBytes(removed.storageKey);
  return NextResponse.json({ ok: true });
}
