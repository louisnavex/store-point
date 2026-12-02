'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { FormLabel } from '@/components/ui/label';
import { updateStoreDetails } from './actions';

export function EditStoreDialog({
  storeId,
  initialName,
  initialCurrency,
  initialCurrencySymbol,
  initialTagline,
}: {
  storeId: string;
  initialName: string;
  initialCurrency: string;
  initialCurrencySymbol: string;
  initialTagline: string;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState(initialName);
  const [currency, setCurrency] = React.useState(initialCurrency);
  const [currencySymbol, setCurrencySymbol] = React.useState(initialCurrencySymbol);
  const [tagline, setTagline] = React.useState(initialTagline);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setName(initialName);
      setCurrency(initialCurrency);
      setCurrencySymbol(initialCurrencySymbol);
      setTagline(initialTagline);
    }
  }, [open, initialName, initialCurrency, initialCurrencySymbol, initialTagline]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await updateStoreDetails({
      storeId,
      name,
      currency,
      currencySymbol,
      tagline,
    });
    setBusy(false);
    if (res?.error) {
      toast.error(res.error);
      return;
    }
    toast.success('Store updated');
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="h-8 px-2" aria-label={`Edit ${initialName}`}>
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit store details</DialogTitle>
          <DialogDescription>
            Update the branch name, currency settings, and tagline.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <FormLabel required>Store name</FormLabel>
            <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <FormLabel required>Currency code</FormLabel>
              <Input
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                required
                maxLength={8}
              />
            </div>
            <div>
              <FormLabel>Currency symbol</FormLabel>
              <Input
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                placeholder="Auto"
                maxLength={10}
              />
            </div>
          </div>
          <div>
            <FormLabel>Tagline</FormLabel>
            <Input
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="Fresh. Local. Daily."
              maxLength={140}
            />
          </div>
          <Button type="submit" disabled={busy} className="w-full">
            {busy ? 'Saving…' : 'Save changes'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
