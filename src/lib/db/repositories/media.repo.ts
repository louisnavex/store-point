// Storefront & product media asset metadata repository.
//
// Binary bytes are stored on the platform's persistent UPLOAD_DIR volume via
// `writeAttachmentBytes` / `readAttachmentBytes` / `deleteAttachmentBytes`
// (same lightweight storage engine used by rich messaging). Only metadata rows
// live in SQLite and sync through the Mongo outbox.

import { getDB } from '../sqlite';
import { nowISO, type MediaAsset, type MediaAssetOwner } from '../../types';
import { newId } from '../../ids';
import { writeTx } from './_tx';

export const STOREFRONT_MEDIA_MAX_BYTES = 5 * 1024 * 1024; // 5 MB per image
export const MAX_PRODUCT_IMAGES = 6;

export const ALLOWED_STOREFRONT_IMAGE_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

/** Sniff leading magic bytes so mislabelled non-images cannot enter storage. */
export function hasValidImageSignature(bytes: Buffer, mimeType: string): boolean {
  if (bytes.byteLength < 12) return false;
  const mime = mimeType.toLowerCase();
  if (mime === 'image/png') {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === 'image/gif') {
    const header = bytes.subarray(0, 6).toString('ascii');
    return header === 'GIF87a' || header === 'GIF89a';
  }
  if (mime === 'image/webp') {
    return (
      bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
      bytes.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function mediaAssetUrl(id: string): string {
  return `/api/storefront/media/${id}`;
}

export interface CreateMediaAssetInput {
  id?: string;
  storeId: string;
  ownerType: MediaAssetOwner;
  ownerId: string;
  mimeType: string;
  fileName: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  storageKey: string;
  createdBy: string;
}

export const mediaRepo = {
  create(input: CreateMediaAssetInput): MediaAsset {
    return writeTx((d) => {
      const asset: MediaAsset = {
        id: input.id ?? newId(),
        storeId: input.storeId,
        ownerType: input.ownerType,
        ownerId: input.ownerId,
        mimeType: input.mimeType === 'image/jpg' ? 'image/jpeg' : input.mimeType,
        fileName: input.fileName,
        byteSize: input.byteSize,
        width: input.width,
        height: input.height,
        storageKey: input.storageKey,
        createdBy: input.createdBy,
        createdAt: nowISO(),
        deletedAt: null,
      };
      d.prepare(
        `INSERT INTO media_assets(id,storeId,ownerType,ownerId,mimeType,fileName,byteSize,width,height,storageKey,createdBy,createdAt)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        asset.id,
        asset.storeId,
        asset.ownerType,
        asset.ownerId,
        asset.mimeType,
        asset.fileName,
        asset.byteSize,
        asset.width,
        asset.height,
        asset.storageKey,
        asset.createdBy,
        asset.createdAt,
      );
      return {
        result: asset,
        outbox: [{ op: 'upsert', collection: 'MediaAsset', docId: asset.id, payload: asset }],
      };
    });
  },

  byId(id: string): MediaAsset | undefined {
    return getDB()
      .prepare<[string], MediaAsset>('SELECT * FROM media_assets WHERE id=? AND deletedAt IS NULL')
      .get(id);
  },

  byIdForStore(storeId: string, id: string): MediaAsset | undefined {
    return getDB()
      .prepare<[string, string], MediaAsset>(
        'SELECT * FROM media_assets WHERE storeId=? AND id=? AND deletedAt IS NULL',
      )
      .get(storeId, id);
  },

  listForOwner(storeId: string, ownerType: MediaAssetOwner, ownerId: string): MediaAsset[] {
    return getDB()
      .prepare<[string, string, string], MediaAsset>(
        'SELECT * FROM media_assets WHERE storeId=? AND ownerType=? AND ownerId=? AND deletedAt IS NULL ORDER BY createdAt ASC',
      )
      .all(storeId, ownerType, ownerId);
  },

  softDelete(storeId: string, id: string): MediaAsset | undefined {
    return writeTx((d) => {
      const cur = d
        .prepare<[string, string], MediaAsset>(
          'SELECT * FROM media_assets WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, id);
      if (!cur) return { result: undefined, outbox: [] };
      const deletedAt = nowISO();
      const next: MediaAsset = { ...cur, deletedAt };
      d.prepare('UPDATE media_assets SET deletedAt=? WHERE storeId=? AND id=?').run(
        deletedAt,
        storeId,
        id,
      );
      return {
        result: next,
        outbox: [{ op: 'soft_delete', collection: 'MediaAsset', docId: id, payload: next }],
      };
    });
  },

  /** Storage keys referenced by live product/storefront media rows (for orphan GC). */
  referencedStorageKeys(): Set<string> {
    const rows = getDB()
      .prepare<[], { storageKey: string }>(
        'SELECT storageKey FROM media_assets WHERE deletedAt IS NULL',
      )
      .all();
    return new Set(rows.map((row) => row.storageKey));
  },
};
