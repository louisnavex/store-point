'use client';
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Layers, Plus, Tag, CornerDownRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormLabel } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { createCategory } from './actions';

interface CategoryRow {
  id: string;
  name: string;
  description: string;
  parentId?: string | null;
  productCount: number;
}

export function CategoryManagerDialog({
  storeId,
  categories,
}: {
  storeId: string;
  categories: CategoryRow[];
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [parentId, setParentId] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  const parentCategories = categories.filter((c) => !c.parentId);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) {
      toast.error('Category name is required.');
      return;
    }
    setBusy(true);
    const fd = new FormData();
    fd.append('name', name);
    fd.append('description', description);
    if (parentId) fd.append('parentId', parentId);

    const result = (await createCategory(storeId, fd)) as { error?: string };
    setBusy(false);
    if (result?.error) {
      toast.error(result.error);
      return;
    }
    toast.success('Category created');
    setName('');
    setDescription('');
    setParentId('');
    router.refresh();
  }

  // Group into parent -> subcategories for display
  const topCategories = categories.filter((c) => !c.parentId);
  const subCategoriesMap = new Map<string, CategoryRow[]>();
  for (const c of categories) {
    if (c.parentId) {
      const list = subCategoriesMap.get(c.parentId) || [];
      list.push(c);
      subCategoriesMap.set(c.parentId, list);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Tag className="h-4 w-4" /> Categories
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Product categories & subcategories</DialogTitle>
          <DialogDescription>
            Organize products with parent categories and subcategories for the catalogue and public shop.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} className="grid gap-3 rounded-lg border bg-muted/20 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <FormLabel required>Category name</FormLabel>
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Beverages or Soft Drinks"
                maxLength={60}
                autoFocus
              />
            </div>
            <div>
              <FormLabel hint="Optional">Parent category</FormLabel>
              <select
                value={parentId}
                onChange={(event) => setParentId(event.target.value)}
                className="w-full rounded-lg border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="">None (Top-level)</option>
                {parentCategories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <FormLabel hint="Optional">Description</FormLabel>
            <Input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="A short note for your team"
              maxLength={200}
            />
          </div>
          <div className="flex justify-end pt-1">
            <Button type="submit" size="sm" disabled={busy}>
              <Plus className="h-4 w-4" /> {busy ? 'Creating…' : 'Create category'}
            </Button>
          </div>
        </form>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-medium">Category hierarchy</p>
            <span className="text-xs text-muted-foreground">{categories.length} total</span>
          </div>
          {categories.length === 0 ? (
            <div className="rounded-lg border border-dashed px-4 py-8 text-center">
              <Layers className="mx-auto h-5 w-5 text-muted-foreground" />
              <p className="mt-2 text-sm font-medium">No categories yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Create one above, then assign products from the product form.
              </p>
            </div>
          ) : (
            <ul className="max-h-64 divide-y overflow-y-auto rounded-lg border">
              {topCategories.map((cat) => {
                const subs = subCategoriesMap.get(cat.id) || [];
                return (
                  <React.Fragment key={cat.id}>
                    <li className="flex items-start justify-between gap-3 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{cat.name}</p>
                        {cat.description && (
                          <p className="truncate text-xs text-muted-foreground">{cat.description}</p>
                        )}
                      </div>
                      <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
                        {cat.productCount} {cat.productCount === 1 ? 'product' : 'products'}
                      </span>
                    </li>
                    {subs.map((sub) => (
                      <li key={sub.id} className="flex items-start justify-between gap-3 bg-muted/30 px-3 py-2 pl-7">
                        <div className="flex items-center gap-2 min-w-0">
                          <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium">{sub.name}</p>
                            {sub.description && (
                              <p className="truncate text-[11px] text-muted-foreground">{sub.description}</p>
                            )}
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
                          {sub.productCount} {sub.productCount === 1 ? 'product' : 'products'}
                        </span>
                      </li>
                    ))}
                  </React.Fragment>
                );
              })}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
