'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormLabel } from '@/components/ui/label';
import { Save, Star } from 'lucide-react';
import { saveStorefrontProduct, setProductFeatured } from './actions';
import {
  ProductMediaUploader,
  deleteRemovedMediaAssets,
} from '@/components/storefront/product-media-uploader';

export interface StorefrontProductRowData {
  id: string;
  sku: string;
  name: string;
  cataloguePriceCents: number;
  onlinePriceCents: number | null;
  onlineCompareAtCents: number | null;
  onlineImagesJson: string;
  stockQty: number;
  active: 0 | 1;
  onlinePublished: 0 | 1;
  onlineFeatured: 0 | 1;
}

function parseImages(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string').slice(0, 6)
      : [];
  } catch {
    return [];
  }
}

export function StorefrontProductRow({
  storeId,
  product,
  published,
  toggleBusy,
  onTogglePublished,
  canManage = true,
}: {
  storeId: string;
  product: StorefrontProductRowData;
  published?: boolean;
  toggleBusy?: boolean;
  onTogglePublished?: (next: boolean) => void;
  canManage?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [price, setPrice] = React.useState(
    product.onlinePriceCents === null ? '' : (product.onlinePriceCents / 100).toFixed(2),
  );
  const [compareAt, setCompareAt] = React.useState(
    product.onlineCompareAtCents === null ? '' : (product.onlineCompareAtCents / 100).toFixed(2),
  );
  const [savedImages, setSavedImages] = React.useState<string[]>(() => parseImages(product.onlineImagesJson));
  const [images, setImages] = React.useState<string[]>(() => parseImages(product.onlineImagesJson));
  const [featured, setFeatured] = React.useState(product.onlineFeatured === 1);
  const [featuring, setFeaturing] = React.useState(false);

  async function toggleFeatured() {
    const next = !featured;
    setFeaturing(true);
    setFeatured(next);
    const result = await setProductFeatured(storeId, product.id, next);
    setFeaturing(false);
    if ('error' in result) {
      setFeatured(!next);
      toast.error(result.error);
      return;
    }
    toast.success(next ? 'Added to the featured collection' : 'Removed from featured');
    router.refresh();
  }

  async function save() {
    const trimmed = price.trim();
    const onlinePriceCents = trimmed === '' ? null : Math.round(Number(trimmed) * 100);
    if (onlinePriceCents !== null && (!Number.isFinite(onlinePriceCents) || onlinePriceCents < 0)) {
      toast.error('Enter a valid price or leave it blank to use the catalogue price.');
      return;
    }

    const trimmedCompare = compareAt.trim();
    const onlineCompareAtCents = trimmedCompare === '' ? null : Math.round(Number(trimmedCompare) * 100);
    if (onlineCompareAtCents !== null && (!Number.isFinite(onlineCompareAtCents) || onlineCompareAtCents < 0)) {
      toast.error('Enter a valid compare-at price or leave it blank.');
      return;
    }
    const effectivePrice = onlinePriceCents ?? product.cataloguePriceCents;
    if (onlineCompareAtCents !== null && onlineCompareAtCents <= effectivePrice) {
      toast.error('Compare-at price must be higher than the selling price to show a discount.');
      return;
    }

    setBusy(true);
    const result = await saveStorefrontProduct(storeId, product.id, {
      onlinePriceCents,
      onlineCompareAtCents,
      images,
    });
    setBusy(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    void deleteRemovedMediaAssets(savedImages, images);
    setSavedImages(images);
    toast.success('Storefront listing updated');
    setOpen(false);
    router.refresh();
  }

  const isPublished = published ?? product.onlinePublished === 1;

  return (
    <li className="py-3.5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted text-xs font-semibold text-muted-foreground">
            {images[0] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={images[0]}
                alt=""
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            ) : (
              (product.name.trim()[0] ?? '?').toUpperCase()
            )}
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{product.name}</div>
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
              <span>{product.sku}</span>
              <span>· {product.stockQty} on hand</span>
              <span>
                ·{' '}
                {product.onlinePriceCents === null
                  ? `catalogue ${(product.cataloguePriceCents / 100).toFixed(2)}`
                  : `online ${(product.onlinePriceCents / 100).toFixed(2)}`}
              </span>
              {product.onlineCompareAtCents ? (
                <span>(was {(product.onlineCompareAtCents / 100).toFixed(2)})</span>
              ) : null}
              <span>· {images.length > 0 ? `${images.length} photo${images.length === 1 ? '' : 's'}` : 'no photos'}</span>
              {product.active === 0 ? <span className="text-destructive">· inactive</span> : null}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canManage && onTogglePublished ? (
            <label
              className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border px-3 text-xs font-medium transition ${
                isPublished
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-border bg-background text-muted-foreground'
              } ${toggleBusy || product.active === 0 ? 'cursor-not-allowed opacity-60' : ''}`}
            >
              <input
                type="checkbox"
                checked={isPublished}
                disabled={toggleBusy || product.active === 0}
                onChange={(event) => onTogglePublished(event.target.checked)}
                className="h-4 w-4 rounded"
              />
              {isPublished ? 'Listed' : 'Hidden'}
            </label>
          ) : (
            <span
              className={`inline-flex h-8 items-center rounded-md border px-2.5 text-xs font-medium ${
                isPublished
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-border bg-background text-muted-foreground'
              }`}
            >
              {isPublished ? 'Listed' : 'Hidden'}
            </span>
          )}
          {canManage ? (
            <>
              <Button
                type="button"
                size="sm"
                variant={featured ? 'default' : 'outline'}
                aria-pressed={featured}
                disabled={featuring}
                onClick={toggleFeatured}
                title="Highlight this product in the storefront's featured collection"
              >
                <Star className={`h-4 w-4 ${featured ? 'fill-current' : ''}`} />
                {featured ? 'Featured' : 'Feature'}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setOpen((value) => !value)}>
                {open ? 'Close editor' : 'Edit listing'}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {open ? (
        <div className="mt-3 space-y-4 rounded-md border bg-muted/30 p-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <FormLabel hint={`Catalogue ${(product.cataloguePriceCents / 100).toFixed(2)}`}>
                Online price
              </FormLabel>
              <Input
                type="number"
                min={0}
                step="0.01"
                value={price}
                placeholder={(product.cataloguePriceCents / 100).toFixed(2)}
                onChange={(event) => setPrice(event.target.value)}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                Leave blank to use the catalogue price.
              </p>
            </div>
            <div>
              <FormLabel hint="Strikethrough price for sales">Compare-at price</FormLabel>
              <Input
                type="number"
                min={0}
                step="0.01"
                value={compareAt}
                placeholder="Optional (e.g. 29.00)"
                onChange={(event) => setCompareAt(event.target.value)}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                Must exceed selling price to show a discount badge.
              </p>
            </div>
          </div>
          <div>
            <FormLabel hint={`${images.length}/6`}>Product gallery</FormLabel>
            <ProductMediaUploader
              ownerId={product.id}
              urls={images}
              onUrlsChange={setImages}
              disabled={busy}
              compact
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" onClick={save} disabled={busy}>
              <Save className="h-4 w-4" /> {busy ? 'Saving…' : 'Save listing'}
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
