'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormLabel } from '@/components/ui/label';
import { ImagePlus, Save, Star, Trash2 } from 'lucide-react';
import { saveStorefrontProduct, setProductFeatured } from './actions';

export interface StorefrontProductRowData {
  id: string;
  sku: string;
  name: string;
  cataloguePriceCents: number;
  onlinePriceCents: number | null;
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
      ? parsed.filter((value): value is string => typeof value === 'string').slice(0, 3)
      : [];
  } catch {
    return [];
  }
}

export function StorefrontProductRow({ storeId, product }: { storeId: string; product: StorefrontProductRowData }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [price, setPrice] = React.useState(
    product.onlinePriceCents === null ? '' : (product.onlinePriceCents / 100).toFixed(2),
  );
  const [images, setImages] = React.useState<string[]>(() => parseImages(product.onlineImagesJson));
  const [featured, setFeatured] = React.useState(product.onlineFeatured === 1);
  const [featuring, setFeaturing] = React.useState(false);

  function addImage(file: File) {
    if (images.length >= 3) {
      toast.error('Up to 3 images per product.');
      return;
    }
    if (file.size > 200_000) {
      toast.error('Each image must be under 200KB.');
      return;
    }
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) {
      toast.error('Use PNG, JPEG, WebP, or GIF.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setImages((current) => [...current, String(reader.result)].slice(0, 3));
    reader.readAsDataURL(file);
  }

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
    setBusy(true);
    const result = await saveStorefrontProduct(storeId, product.id, { onlinePriceCents, images });
    setBusy(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success('Storefront listing updated');
    setOpen(false);
    router.refresh();
  }

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {images[0] ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={images[0]} alt="" className="h-10 w-10 rounded-md border object-cover" />
          ) : null}
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{product.name}</div>
            <div className="text-xs text-muted-foreground">
              {product.sku} · {product.stockQty} on hand ·{' '}
              {product.onlinePriceCents === null
                ? 'catalogue price'
                : `online price ${(product.onlinePriceCents / 100).toFixed(2)}`}
              {images.length > 0 ? ` · ${images.length} image${images.length === 1 ? '' : 's'}` : ''}
              {product.onlineFeatured === 1 ? ' · featured' : ''}
              {product.active === 0 ? ' · inactive (hidden)' : ''}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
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
        </div>
      </div>

      {open ? (
        <div className="mt-3 space-y-3 rounded-md border bg-muted/30 p-3">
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
              <FormLabel hint={`${images.length}/3`}>Images</FormLabel>
              <div className="flex flex-wrap items-center gap-2">
                {images.map((src, index) => (
                  <div key={`${index}-${src.slice(-8)}`} className="relative h-14 w-14 overflow-hidden rounded-md border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt="" className="h-full w-full object-cover" />
                    <button
                      type="button"
                      aria-label="Remove image"
                      onClick={() => setImages((current) => current.filter((_, i) => i !== index))}
                      className="absolute right-0 top-0 rounded-bl bg-black/60 p-0.5 text-white"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {images.length < 3 ? (
                  <label className="flex h-14 w-14 cursor-pointer items-center justify-center rounded-md border border-dashed text-muted-foreground">
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) addImage(file);
                      }}
                    />
                    <ImagePlus className="h-5 w-5" />
                  </label>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Under 200KB each, stored offline-safe.</p>
            </div>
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
