// Authenticated media upload endpoint for product & storefront assets.
//
// Streams multipart raster images directly onto the platform's persistent
// UPLOAD_DIR storage volume (via `writeAttachmentBytes`) and records metadata
// in SQLite + Mongo outbox (`mediaRepo`), so SQLite and MongoDB stay light
// while binary assets are served from `/api/storefront/media/[id]`.

import { NextResponse } from 'next/server';
import { getOptionalUser, isRootUser } from '@/lib/auth/guards';
import { membershipsRepo } from '@/lib/db/repositories/memberships.repo';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { storefrontRepo } from '@/lib/db/repositories/storefront.repo';
import {
  ALLOWED_STOREFRONT_IMAGE_MIME,
  STOREFRONT_MEDIA_MAX_BYTES,
  hasValidImageSignature,
  mediaAssetUrl,
  mediaRepo,
} from '@/lib/db/repositories/media.repo';
import { can, canAny, Permission, rolesOf } from '@/lib/rbac';
import { newId } from '@/lib/ids';
import { deleteAttachmentBytes, safeFileName, writeAttachmentBytes } from '@/lib/messaging/attachments';
import type { MediaAssetOwner, Role } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function parseDimension(value: FormDataEntryValue | null): number | null {
  if (value === null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(Math.round(n), 20000);
}

export async function POST(request: Request) {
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
  if (!canAny(roles, [Permission.ProductsWrite, Permission.StorefrontProductsManage, Permission.StorefrontManage])) {
    return NextResponse.json({ error: 'You do not have permission to upload media.' }, { status: 403 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Invalid upload payload.' }, { status: 400 });
  }

  const file = formData.get('file');
  const ownerTypeRaw = String(formData.get('ownerType') ?? 'product');
  const ownerId = String(formData.get('ownerId') ?? '').trim();
  if (!(file instanceof File) || file.size <= 0) {
    return NextResponse.json({ error: 'Choose an image file to upload.' }, { status: 400 });
  }
  if (file.size > STOREFRONT_MEDIA_MAX_BYTES) {
    return NextResponse.json({ error: 'Images must be 5 MB or smaller.' }, { status: 400 });
  }

  const mimeType = (file.type || '').toLowerCase();
  if (!ALLOWED_STOREFRONT_IMAGE_MIME.has(mimeType)) {
    return NextResponse.json({ error: 'Use PNG, JPEG, WebP, or GIF images.' }, { status: 400 });
  }

  if (ownerTypeRaw !== 'product' && ownerTypeRaw !== 'storefront_logo' && ownerTypeRaw !== 'storefront_hero') {
    return NextResponse.json({ error: 'Invalid media target.' }, { status: 400 });
  }
  const ownerType: MediaAssetOwner = ownerTypeRaw;

  if (ownerType === 'product') {
    if (!canAny(roles, [Permission.ProductsWrite, Permission.StorefrontProductsManage, Permission.StorefrontManage])) {
      return NextResponse.json({ error: 'You do not have permission to upload product media.' }, { status: 403 });
    }
    if (!ownerId || !productsRepo.byId(storeId, ownerId)) {
      return NextResponse.json({ error: 'Product not found in this store.' }, { status: 404 });
    }
  } else {
    if (!can(roles, Permission.StorefrontManage)) {
      return NextResponse.json({ error: 'You do not have permission to update storefront branding media.' }, { status: 403 });
    }
    const storefront = storefrontRepo.byStoreId(storeId);
    if (!storefront || (ownerId && ownerId !== storefront.id)) {
      return NextResponse.json({ error: 'Storefront not found in this store.' }, { status: 404 });
    }
  }

  const resolvedOwnerId =
    ownerType === 'product' ? ownerId : storefrontRepo.ensureForStore(storeId, session.userId).id;

  const bytes = Buffer.from(await file.arrayBuffer());
  if (!hasValidImageSignature(bytes, mimeType)) {
    return NextResponse.json(
      { error: 'File contents do not match a supported PNG, JPEG, WebP, or GIF image.' },
      { status: 400 },
    );
  }

  const assetId = newId();
  const storageKey = writeAttachmentBytes(storeId, assetId, bytes);
  try {
    const asset = mediaRepo.create({
      id: assetId,
      storeId,
      ownerType,
      ownerId: resolvedOwnerId,
      mimeType,
      fileName: safeFileName(file.name),
      byteSize: bytes.byteLength,
      width: parseDimension(formData.get('width')),
      height: parseDimension(formData.get('height')),
      storageKey,
      createdBy: session.userId,
    });
    return NextResponse.json({
      ok: true,
      id: asset.id,
      url: mediaAssetUrl(asset.id),
      mimeType: asset.mimeType,
      fileName: asset.fileName,
      byteSize: asset.byteSize,
      width: asset.width,
      height: asset.height,
    });
  } catch (error) {
    deleteAttachmentBytes(storageKey);
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
