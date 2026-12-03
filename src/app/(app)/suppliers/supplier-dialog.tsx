'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Plus, Pencil, Archive } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { FormLabel } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import type { Supplier } from '@/lib/types';
import { createSupplier, updateSupplier, archiveSupplier } from '../purchases/actions';

type SupplierDraft = {
  name: string;
  contactName: string;
  email: string;
  phone: string;
  address: string;
  notes: string;
};

function emptyDraft(supplier?: Supplier): SupplierDraft {
  return {
    name: supplier?.name ?? '',
    contactName: supplier?.contactName ?? '',
    email: supplier?.email ?? '',
    phone: supplier?.phone ?? '',
    address: supplier?.address ?? '',
    notes: supplier?.notes ?? '',
  };
}

function SupplierFormDialog({
  storeId,
  supplier,
  open,
  onOpenChange,
}: {
  storeId: string;
  supplier?: Supplier;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<SupplierDraft>(() => emptyDraft(supplier));
  const [saving, setSaving] = useState(false);
  const editing = Boolean(supplier);

  function set<K extends keyof SupplierDraft>(key: K, value: SupplierDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.name.trim().length < 2) {
      toast.error('Give the supplier a clear name.');
      return;
    }
    setSaving(true);
    const result = editing
      ? await updateSupplier(storeId, { supplierId: supplier!.id, ...draft })
      : await createSupplier(storeId, draft);
    setSaving(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success(editing ? 'Supplier updated' : 'Supplier added');
    onOpenChange(false);
    if (!editing) setDraft(emptyDraft());
    router.refresh();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(emptyDraft(supplier));
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit supplier' : 'Add supplier'}</DialogTitle>
          <DialogDescription>
            Suppliers are how purchase orders, receiving, and payables are tracked. Contact details are optional.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <FormLabel required>Supplier name</FormLabel>
              <Input
                value={draft.name}
                onChange={(event) => set('name', event.target.value)}
                maxLength={120}
                placeholder="e.g. Northside Wholesale Ltd"
              />
            </div>
            <div>
              <FormLabel>Contact person</FormLabel>
              <Input
                value={draft.contactName}
                onChange={(event) => set('contactName', event.target.value)}
                maxLength={120}
                placeholder="e.g. Amina Bello"
              />
            </div>
            <div>
              <FormLabel>Phone</FormLabel>
              <Input
                value={draft.phone}
                onChange={(event) => set('phone', event.target.value)}
                maxLength={60}
                placeholder="+1 555 0100"
              />
            </div>
            <div className="sm:col-span-2">
              <FormLabel>Email</FormLabel>
              <Input
                type="email"
                value={draft.email}
                onChange={(event) => set('email', event.target.value)}
                maxLength={160}
                placeholder="orders@supplier.com"
              />
            </div>
            <div className="sm:col-span-2">
              <FormLabel hint="Used on receipts and statements">Address</FormLabel>
              <Input
                value={draft.address}
                onChange={(event) => set('address', event.target.value)}
                maxLength={300}
                placeholder="Warehouse or billing address"
              />
            </div>
            <div className="sm:col-span-2">
              <FormLabel>Notes</FormLabel>
              <Textarea
                value={draft.notes}
                onChange={(event) => set('notes', event.target.value)}
                maxLength={500}
                rows={2}
                placeholder="Delivery days, minimum order, payment terms…"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save supplier' : 'Add supplier'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AddSupplierDialog({ storeId }: { storeId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" /> Add supplier
      </Button>
      <SupplierFormDialog storeId={storeId} open={open} onOpenChange={setOpen} />
    </>
  );
}

export function EditSupplierDialog({ storeId, supplier }: { storeId: string; supplier: Supplier }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <Pencil className="h-3.5 w-3.5" /> Edit
      </Button>
      <SupplierFormDialog storeId={storeId} supplier={supplier} open={open} onOpenChange={setOpen} />
    </>
  );
}

export function ArchiveSupplierButton({ storeId, supplier }: { storeId: string; supplier: Supplier }) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [working, setWorking] = useState(false);

  async function archive() {
    setWorking(true);
    const result = await archiveSupplier(storeId, supplier.id);
    setWorking(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    setConfirmOpen(false);
    toast.success('Supplier archived');
    router.refresh();
  }

  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setConfirmOpen(true)} disabled={working}>
        <Archive className="h-3.5 w-3.5" /> {working ? 'Archiving…' : 'Archive'}
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Archive ${supplier.name}?`}
        description="Open purchase orders with this supplier must be closed or received before archiving."
        confirmLabel="Archive supplier"
        variant="destructive"
        busy={working}
        onConfirm={archive}
      />
    </>
  );
}
