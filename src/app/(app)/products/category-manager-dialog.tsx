'use client';
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { CornerDownRight, Layers, Pencil, Plus, Tag, Trash2, X, Check } from 'lucide-react';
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
import { createCategory, deleteCategory, updateCategory } from './actions';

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

  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editName, setEditName] = React.useState('');
  const [editDescription, setEditDescription] = React.useState('');
  const [editParentId, setEditParentId] = React.useState('');
  const [savingEdit, setSavingEdit] = React.useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);

  const topCategories = React.useMemo(() => categories.filter((c) => !c.parentId), [categories]);
  const subCategoriesMap = React.useMemo(() => {
    const map = new Map<string, CategoryRow[]>();
    for (const c of categories) {
      if (c.parentId) {
        const list = map.get(c.parentId) || [];
        list.push(c);
        map.set(c.parentId, list);
      }
    }
    return map;
  }, [categories]);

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

  function startEdit(cat: CategoryRow) {
    setConfirmDeleteId(null);
    setEditingId(cat.id);
    setEditName(cat.name);
    setEditDescription(cat.description ?? '');
    setEditParentId(cat.parentId ?? '');
  }

  async function saveEdit(cat: CategoryRow) {
    if (!editName.trim()) {
      toast.error('Category name is required.');
      return;
    }
    setSavingEdit(true);
    const fd = new FormData();
    fd.append('id', cat.id);
    fd.append('name', editName);
    fd.append('description', editDescription);
    fd.append('parentId', editParentId);

    const result = (await updateCategory(storeId, fd)) as { error?: string };
    setSavingEdit(false);
    if (result?.error) {
      toast.error(result.error);
      return;
    }
    toast.success('Category updated');
    setEditingId(null);
    router.refresh();
  }

  async function confirmDelete(catId: string) {
    setDeletingId(catId);
    const result = (await deleteCategory(storeId, catId)) as { error?: string };
    setDeletingId(null);
    if (result?.error) {
      toast.error(result.error);
      return;
    }
    toast.success('Category removed');
    setConfirmDeleteId(null);
    if (editingId === catId) setEditingId(null);
    router.refresh();
  }

  function renderCategoryRow(cat: CategoryRow, isSub: boolean) {
    const subs = subCategoriesMap.get(cat.id) ?? [];
    const isEditing = editingId === cat.id;
    const isConfirmingDelete = confirmDeleteId === cat.id;
    const isBusyDelete = deletingId === cat.id;

    if (isEditing) {
      return (
        <li key={cat.id} className={isSub ? 'bg-muted/30 px-3 py-3 pl-7' : 'px-3 py-3'}>
          <div className="space-y-2.5">
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <FormLabel required>Name</FormLabel>
                <Input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  maxLength={60}
                  autoFocus
                />
              </div>
              <div>
                <FormLabel>Parent category</FormLabel>
                <select
                  value={editParentId}
                  onChange={(e) => setEditParentId(e.target.value)}
                  disabled={subs.length > 0}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="">None (Top-level)</option>
                  {topCategories
                    .filter((parent) => parent.id !== cat.id)
                    .map((parent) => (
                      <option key={parent.id} value={parent.id}>
                        {parent.name}
                      </option>
                    ))}
                </select>
                {subs.length > 0 && (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Has {subs.length} subcategor{subs.length === 1 ? 'y' : 'ies'} so it stays top-level.
                  </p>
                )}
              </div>
            </div>
            <div>
              <FormLabel>Description</FormLabel>
              <Input
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                maxLength={200}
                placeholder="Optional note"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={savingEdit}
                onClick={() => setEditingId(null)}
              >
                <X className="h-3.5 w-3.5" /> Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={savingEdit}
                onClick={() => void saveEdit(cat)}
              >
                <Check className="h-3.5 w-3.5" /> {savingEdit ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </div>
        </li>
      );
    }

    return (
      <li
        key={cat.id}
        className={`flex items-center justify-between gap-2 px-3 py-2.5 ${
          isSub ? 'bg-muted/30 pl-7' : ''
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {isSub && <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
          <div className="min-w-0 flex-1">
            <p className={`truncate ${isSub ? 'text-xs font-medium' : 'text-sm font-semibold'}`}>
              {cat.name}
            </p>
            {cat.description && (
              <p className="truncate text-[11px] text-muted-foreground">{cat.description}</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span className="text-xs tabular-nums text-muted-foreground">
            {cat.productCount} item{cat.productCount === 1 ? '' : 's'}
          </span>

          {isConfirmingDelete ? (
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={isBusyDelete}
                onClick={() => void confirmDelete(cat.id)}
                className="h-8 px-2 text-xs"
              >
                {isBusyDelete ? '…' : 'Remove'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={isBusyDelete}
                onClick={() => setConfirmDeleteId(null)}
                className="h-8 px-2 text-xs"
              >
                Cancel
              </Button>
            </div>
          ) : (
            <>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                onClick={() => startEdit(cat)}
                className="h-8 w-8 text-muted-foreground hover:text-foreground"
                aria-label={`Edit ${cat.name}`}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                onClick={() => {
                  setEditingId(null);
                  setConfirmDeleteId(cat.id);
                }}
                className="h-8 w-8 text-muted-foreground hover:text-destructive"
                aria-label={`Delete ${cat.name}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </>
          )}
        </div>
      </li>
    );
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-9 sm:h-10">
          <Tag className="h-4 w-4" /> Categories
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Product categories &amp; subcategories</DialogTitle>
          <DialogDescription>
            Create, rename, nest, or remove categories for your catalogue and online shop.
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
                className="h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="">None (Top-level)</option>
                {topCategories.map((cat) => (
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
            <span className="text-xs tabular-nums text-muted-foreground">{categories.length} total</span>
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
            <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border scroll-thin sm:max-h-80">
              {topCategories.map((cat) => {
                const subs = subCategoriesMap.get(cat.id) ?? [];
                return (
                  <React.Fragment key={cat.id}>
                    {renderCategoryRow(cat, false)}
                    {subs.map((sub) => renderCategoryRow(sub, true))}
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
