'use client';
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { FormLabel } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { ChevronDown, ChevronUp, Layers, Plus, Trash2 } from 'lucide-react';
import { createProduct, updateProduct, deleteProduct, saveProductImages } from './actions';
import {
  ProductMediaUploader,
  deleteRemovedMediaAssets,
  uploadMediaFile,
} from '@/components/storefront/product-media-uploader';

const schema = z.object({
  sku: z.string().min(1).max(40),
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional().default(''),
  categoryId: z.string().max(60).optional().default(''),
  costCents: z.coerce.number().int().nonnegative().default(0),
  sellCents: z.coerce.number().int().nonnegative(),
  stockQty: z.coerce.number().int().nonnegative(),
  lowStockThreshold: z.coerce.number().int().nonnegative().default(5),
  active: z.boolean().default(true),
  trackStock: z.boolean().default(true),
});
type Values = z.infer<typeof schema>;

export interface ProductVariantInit {
  id?: string;
  sku: string;
  name: string;
  priceDeltaCents: number;
  stockQty: number;
  active: boolean;
}

interface VariantDraft {
  key: string;
  id?: string;
  sku: string;
  name: string;
  priceDelta: string;
  stockQty: string;
  active: boolean;
}

interface Initial {
  id?: string;
  sku: string;
  name: string;
  description: string;
  categoryId: string;
  costCents: number;
  sellCents: number;
  stockQty: number;
  lowStockThreshold: number;
  active: boolean;
  trackStock: boolean;
  images?: string[];
  variants?: ProductVariantInit[];
}

export function ProductForm({
  storeId,
  mode,
  initial,
  categories,
  isManagerPlus,
  onClose,
}: {
  storeId: string;
  mode: 'create' | 'edit';
  initial?: Initial;
  categories: Array<{ id: string; name: string; parentId?: string | null }>;
  isManagerPlus: boolean;
  onClose?: () => void;
}) {
  const router = useRouter();
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const orderedCategories = React.useMemo(() => {
    const parents = categories.filter((c) => !c.parentId);
    const byParent = new Map<string, Array<{ id: string; name: string; parentId?: string | null }>>();
    for (const c of categories) {
      if (c.parentId) {
        const list = byParent.get(c.parentId) ?? [];
        list.push(c);
        byParent.set(c.parentId, list);
      }
    }
    const out: Array<{ id: string; label: string }> = [];
    for (const p of parents) {
      out.push({ id: p.id, label: p.name });
      for (const child of byParent.get(p.id) ?? []) {
        out.push({ id: child.id, label: `${p.name} › ${child.name}` });
      }
    }
    // Include any orphaned subcategories defensively
    const seen = new Set(out.map((item) => item.id));
    for (const c of categories) {
      if (!seen.has(c.id)) out.push({ id: c.id, label: c.name });
    }
    return out;
  }, [categories]);
  const initialImages = React.useMemo(() => initial?.images ?? [], [initial]);
  const [images, setImages] = React.useState<string[]>(initialImages);
  const [queuedFiles, setQueuedFiles] = React.useState<File[]>([]);
  const [variantsOpen, setVariantsOpen] = React.useState(
    () => (initial?.variants?.length ?? 0) > 0,
  );
  const [variantDrafts, setVariantDrafts] = React.useState<VariantDraft[]>(() =>
    (initial?.variants ?? []).map((v, i) => ({
      key: v.id ?? `init-${i}`,
      id: v.id,
      sku: v.sku,
      name: v.name,
      priceDelta: (v.priceDeltaCents / 100).toFixed(2),
      stockQty: String(v.stockQty),
      active: v.active,
    })),
  );
  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: initial ?? {
      sku: '',
      name: '',
      description: '',
      categoryId: '',
      costCents: 0,
      sellCents: 0,
      stockQty: 0,
      lowStockThreshold: 5,
      active: true,
      trackStock: true,
    },
  });
  const cost = Number(watch('costCents') || 0);
  const sell = Number(watch('sellCents') || 0);
  const margin = cost > 0 ? Math.round(((sell - cost) / cost) * 1000) / 10 : 0;
  const trackStock = watch('trackStock');

  async function onSubmit(v: Values) {
    const fd = new FormData();
    // Services carry no inventory: zero the stock fields before saving.
    const payload = { ...v, stockQty: v.trackStock ? v.stockQty : 0, lowStockThreshold: v.trackStock ? v.lowStockThreshold : 0 };
    Object.entries(payload).forEach(([k, val]) => fd.append(k, String(val)));
    const serializedVariants = variantDrafts.map((vd) => ({
      ...(vd.id ? { id: vd.id } : {}),
      sku: vd.sku.trim(),
      name: vd.name.trim(),
      priceDeltaCents: Math.round(Number(vd.priceDelta || 0) * 100) || 0,
      stockQty: Math.max(0, Math.floor(Number(vd.stockQty || 0)) || 0),
      active: vd.active,
    }));
    fd.append('variantsJson', JSON.stringify(serializedVariants));
    if (mode === 'edit' && initial?.id) {
      fd.append('id', initial.id);
      fd.append('imagesJson', JSON.stringify(images));
    }
    const result = mode === 'edit' ? await updateProduct(storeId, fd) : await createProduct(storeId, fd);
    if ((result as { error?: string })?.error) {
      setError('name', { message: (result as { error: string }).error });
      toast.error((result as { error: string }).error);
      return;
    }

    if (mode === 'create' && queuedFiles.length > 0 && 'id' in result && result.id) {
      const uploadedUrls: string[] = [];
      for (const file of queuedFiles) {
        try {
          const uploaded = await uploadMediaFile(file, 'product', result.id);
          uploadedUrls.push(uploaded.url);
        } catch (err) {
          toast.error((err as Error).message || `Could not upload ${file.name}`);
        }
      }
      if (uploadedUrls.length > 0) {
        await saveProductImages(storeId, result.id, uploadedUrls);
      }
    }

    if (mode === 'edit') {
      void deleteRemovedMediaAssets(initialImages, images);
    }

    toast.success(mode === 'edit' ? 'Product updated' : 'Product created');
    if (mode === 'create' && onClose) {
      router.refresh();
      onClose();
    } else {
      router.push('/products');
      router.refresh();
      onClose?.();
    }
  }

  async function onDelete() {
    if (!initial?.id) return;
    setDeleting(true);
    const fd = new FormData();
    fd.append('id', initial.id);
    const result = await deleteProduct(storeId, fd);
    setDeleting(false);
    if ((result as { error?: string })?.error) {
      toast.error((result as { error: string }).error);
      return;
    }
    toast.success('Product removed');
    onClose?.();
    router.push('/products');
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="grid gap-5 sm:grid-cols-2">
      <div className="sm:col-span-2 grid gap-4 sm:grid-cols-2">
        <div>
          <FormLabel required hint="Stock keeping unit — a short code like RICE-5KG">SKU</FormLabel>
          <Input placeholder="e.g. RICE-5KG" {...register('sku')} />
          {errors.sku && <p className="mt-1 text-xs text-destructive">{errors.sku.message}</p>}
        </div>
        <div>
          <FormLabel required hint="Shown at the till, on receipts, and in search">Name</FormLabel>
          <Input placeholder="e.g. Rice 5kg bag" {...register('name')} />
          {errors.name && <p className="mt-1 text-xs text-destructive">{errors.name.message}</p>}
        </div>
      </div>

      <div className="sm:col-span-2">
        <FormLabel hint="Brand, size, weight — helps staff identify the product">Description</FormLabel>
        <Textarea rows={3} placeholder="Brand, size, etc." {...register('description')} />
      </div>

      <div className="sm:col-span-2">
        <FormLabel hint="Groups the product in the catalogue and public shop">Category</FormLabel>
        <select
          {...register('categoryId')}
          className="h-10 w-full rounded-md border border-input bg-background px-3 text-base md:text-sm focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <option value="">No category</option>
          {orderedCategories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.label}
            </option>
          ))}
        </select>
        {categories.length === 0 && (
          <p className="mt-1 text-[11px] text-muted-foreground">
            Create categories from the Products page to organize the catalogue.
          </p>
        )}
      </div>

      <div className={isManagerPlus ? '' : 'sm:col-span-2'}>
        <FormLabel required hint="What customers pay for one unit (including tax if applicable)">Sell price</FormLabel>
        <Input
          type="number"
          step="0.01"
          min="0"
          {...register('sellCents', { setValueAs: (v) => Math.round(Number(v) * 100) })}
        />
        {errors.sellCents && <p className="mt-1 text-xs text-destructive">{errors.sellCents.message}</p>}
      </div>
      {isManagerPlus && (
        <div>
          <FormLabel hint="The amount you paid to acquire one unit">Cost price</FormLabel>
          <Input
            type="number"
            step="0.01"
            min="0"
            {...register('costCents', { setValueAs: (v) => Math.round(Number(v || 0) * 100) })}
          />
        </div>
      )}

      <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 rounded" {...register('trackStock')} />
          <span>Tracks stock</span>
        </label>
        <span className="text-xs text-muted-foreground">
          Untick for services (e.g. device charging) that never run out of stock.
        </span>
      </div>

      <div className={trackStock ? '' : 'hidden'}>
        <FormLabel required hint={mode === 'edit' ? 'Use Stock adjustment so the movement has a reason and audit record' : 'Units currently on the shelf'}>Stock quantity</FormLabel>
        <Input type="number" step="1" min="0" readOnly={mode === 'edit'} className={mode === 'edit' ? 'bg-muted/50' : undefined} {...register('stockQty')} />
        {mode === 'edit' && <p className="mt-1 text-[11px] text-muted-foreground">Stock changes are recorded separately with a reason.</p>}
      </div>
      <div className={trackStock ? '' : 'hidden'}>
        <FormLabel hint="Get alerted on the dashboard when stock drops to or below this">Low-stock alert</FormLabel>
        <Input type="number" step="1" min="0" {...register('lowStockThreshold')} />
      </div>

      <div className="sm:col-span-2 flex items-center justify-between rounded-md border bg-muted/30 px-3 py-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 rounded" {...register('active')} />
          <span>Active and visible in the cash register</span>
        </label>
        {isManagerPlus && (
          <span className="text-xs text-muted-foreground">Current margin: <strong className={margin > 30 ? 'text-success' : margin > 0 ? 'text-amber-600' : 'text-destructive'}>{margin}%</strong></span>
        )}
      </div>

      <div className="sm:col-span-2">
        <FormLabel hint="Shown on the online storefront and product table">Product photos</FormLabel>
        <ProductMediaUploader
          ownerId={mode === 'edit' ? (initial?.id ?? null) : null}
          urls={images}
          onUrlsChange={setImages}
          queuedFiles={queuedFiles}
          onQueuedFilesChange={setQueuedFiles}
          disabled={isSubmitting}
        />
      </div>

      {/* Expandable Options / Variants */}
      <div className="sm:col-span-2 rounded-lg border bg-muted/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setVariantsOpen((o) => !o)}
            className="flex items-center gap-2 text-sm font-medium"
          >
            <Layers className="h-4 w-4 text-primary" />
            <span>Options &amp; variants</span>
            <Badge variant="muted" className="tabular-nums">
              {variantDrafts.length}
            </Badge>
            {variantsOpen ? (
              <ChevronUp className="h-4 w-4 text-muted-foreground" />
            ) : (
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            )}
          </button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setVariantsOpen(true);
              const baseSku = (watch('sku') || 'SKU').trim();
              const nextNum = variantDrafts.length + 1;
              setVariantDrafts((prev) => [
                ...prev,
                {
                  key: `v-${Date.now()}-${nextNum}`,
                  sku: `${baseSku}-V${nextNum}`,
                  name: '',
                  priceDelta: '0.00',
                  stockQty: '0',
                  active: true,
                },
              ]);
            }}
          >
            <Plus className="h-3.5 w-3.5" /> Add variant
          </Button>
        </div>
        {variantsOpen && (
          <div className="mt-3 space-y-2.5">
            {variantDrafts.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No variants added. Add sizes, colors, or pack sizes with separate SKUs and price deltas.
              </p>
            ) : (
              variantDrafts.map((vd) => (
                <div
                  key={vd.key}
                  className="grid gap-2 rounded-md border bg-background p-2.5 sm:grid-cols-[1.2fr_1fr_0.8fr_0.7fr_auto]"
                >
                  <div>
                    <label className="mb-1 block text-[11px] text-muted-foreground">Option name</label>
                    <Input
                      placeholder="e.g. Large · Blue"
                      value={vd.name}
                      onChange={(e) =>
                        setVariantDrafts((prev) =>
                          prev.map((x) => (x.key === vd.key ? { ...x, name: e.target.value } : x)),
                        )
                      }
                      required
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-muted-foreground">Variant SKU</label>
                    <Input
                      placeholder="SKU-LG"
                      value={vd.sku}
                      onChange={(e) =>
                        setVariantDrafts((prev) =>
                          prev.map((x) => (x.key === vd.key ? { ...x, sku: e.target.value } : x)),
                        )
                      }
                      required
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-muted-foreground">Price delta (+/-)</label>
                    <Input
                      type="number"
                      step="0.01"
                      className="text-right tabular-nums"
                      value={vd.priceDelta}
                      onChange={(e) =>
                        setVariantDrafts((prev) =>
                          prev.map((x) =>
                            x.key === vd.key ? { ...x, priceDelta: e.target.value } : x,
                          ),
                        )
                      }
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-muted-foreground">Stock</label>
                    <Input
                      type="number"
                      step="1"
                      min="0"
                      className="text-right tabular-nums"
                      value={vd.stockQty}
                      onChange={(e) =>
                        setVariantDrafts((prev) =>
                          prev.map((x) =>
                            x.key === vd.key ? { ...x, stockQty: e.target.value } : x,
                          ),
                        )
                      }
                    />
                  </div>
                  <div className="flex items-end justify-between gap-2 sm:justify-end">
                    <label className="flex h-10 items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={vd.active}
                        onChange={(e) =>
                          setVariantDrafts((prev) =>
                            prev.map((x) =>
                              x.key === vd.key ? { ...x, active: e.target.checked } : x,
                            ),
                          )
                        }
                        className="h-4 w-4 rounded"
                      />
                      Active
                    </label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Remove variant"
                      onClick={() =>
                        setVariantDrafts((prev) => prev.filter((x) => x.key !== vd.key))
                      }
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        {mode === 'edit' && isManagerPlus ? (
          confirmDelete ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="destructive" size="sm" disabled={deleting} onClick={onDelete}>
                {deleting ? 'Removing…' : 'Confirm remove'}
              </Button>
              <Button type="button" variant="ghost" size="sm" disabled={deleting} onClick={() => setConfirmDelete(false)}>
                Keep product
              </Button>
            </div>
          ) : (
            <Button type="button" variant="ghost" className="text-destructive" onClick={() => setConfirmDelete(true)}>
              Delete
            </Button>
          )
        ) : <span />}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => onClose ? onClose() : router.push('/products')}>Cancel</Button>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Saving…' : mode === 'edit' ? 'Save changes' : 'Create product'}
          </Button>
        </div>
      </div>
    </form>
  );
}
