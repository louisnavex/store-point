'use client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ProductForm, type ProductVariantInit } from './product-form';
import { Pencil } from 'lucide-react';

interface ProductData {
  id: string;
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
  images: string[];
  variants?: ProductVariantInit[];
}

export function EditProductDialog({
  product,
  storeId,
  categories,
  isManagerPlus,
}: {
  product: ProductData;
  storeId: string;
  categories: Array<{ id: string; name: string; parentId?: string | null }>;
  isManagerPlus: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          <Pencil className="h-4 w-4" /> Edit
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl lg:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Edit · {product.name}</DialogTitle>
          <DialogDescription>
            SKU {product.sku}. Changes are saved instantly to local store and synced when online.
          </DialogDescription>
        </DialogHeader>
        <ProductForm
          storeId={storeId}
          mode="edit"
          categories={categories}
          isManagerPlus={isManagerPlus}
          initial={{
            id: product.id,
            sku: product.sku,
            name: product.name,
            description: product.description,
            categoryId: product.categoryId,
            costCents: product.costCents,
            sellCents: product.sellCents,
            stockQty: product.stockQty,
            lowStockThreshold: product.lowStockThreshold,
            active: product.active,
            trackStock: product.trackStock,
            images: product.images,
            variants: product.variants ?? [],
          }}
          onClose={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
