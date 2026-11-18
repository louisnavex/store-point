'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Layers, Plus, Tag } from 'lucide-react';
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
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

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
    const result = (await createCategory(storeId, fd)) as { error?: string };
    setBusy(false);
    if (result?.error) {
      toast.error(result.error);
      return;
    }
    toast.success('Category created');
    setName('');
    setDescription('');
    router.refresh();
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
          <DialogTitle>Product categories</DialogTitle>
          <DialogDescription>
            Group products for the catalogue, cash register, and public shop.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} className="grid gap-3 rounded-lg border bg-muted/20 p-4">
          <div>
            <FormLabel required>New category</FormLabel>
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Beverages"
              maxLength={60}
              autoFocus
            />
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
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={busy}>
              <Plus className="h-4 w-4" /> {busy ? 'Creating…' : 'Create category'}
            </Button>
          </div>
        </form>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-medium">Your categories</p>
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
              {categories.map((category) => (
                <li key={category.id} className="flex items-start justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{category.name}</p>
                    {category.description && (
                      <p className="truncate text-xs text-muted-foreground">{category.description}</p>
                    )}
                  </div>
                  <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
                    {category.productCount} {category.productCount === 1 ? 'product' : 'products'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
