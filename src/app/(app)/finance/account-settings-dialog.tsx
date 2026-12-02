'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Settings2, Archive } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { FormLabel } from '@/components/ui/label';
import { SelectInput } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { FINANCE_ACCOUNT_KINDS } from '@/lib/finance-meta';
import { archiveFinanceAccount, updateFinanceAccount } from './actions';

export function AccountSettingsDialog({
  storeId,
  account,
}: {
  storeId: string;
  account: {
    id: string;
    name: string;
    kind: string;
    provider: string;
    accountRef: string;
    note: string;
    balanceCents: number;
  };
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(account.name);
  const [kind, setKind] = useState(account.kind);
  const [provider, setProvider] = useState(account.provider);
  const [accountRef, setAccountRef] = useState(account.accountRef);
  const [note, setNote] = useState(account.note);
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    const result = await updateFinanceAccount(storeId, {
      accountId: account.id,
      name,
      kind,
      provider,
      accountRef,
      note,
    });
    setSaving(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success('Account updated');
    setOpen(false);
    router.refresh();
  }

  async function archive() {
    setArchiving(true);
    const result = await archiveFinanceAccount(storeId, account.id);
    setArchiving(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    setConfirmArchiveOpen(false);
    toast.success('Account archived');
    setOpen(false);
    router.push('/finance');
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Settings2 className="h-4 w-4" /> Manage
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Account settings</DialogTitle>
          <DialogDescription>
            Renaming or re-typing an account never changes its ledger history.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <FormLabel required>Name</FormLabel>
              <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
            </div>
            <div>
              <FormLabel required>Type</FormLabel>
              <SelectInput
                value={kind}
                onValueChange={setKind}
                options={FINANCE_ACCOUNT_KINDS.map((item) => ({ value: item.value, label: item.label }))}
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <FormLabel>Provider</FormLabel>
              <Input value={provider} onChange={(event) => setProvider(event.target.value)} maxLength={80} />
            </div>
            <div>
              <FormLabel>Account reference</FormLabel>
              <Input value={accountRef} onChange={(event) => setAccountRef(event.target.value)} maxLength={80} />
            </div>
          </div>
          <div>
            <FormLabel>Note</FormLabel>
            <Textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} rows={2} />
          </div>
          <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
            <Button
              type="button"
              variant="ghost"
              className="text-destructive"
              onClick={() => setConfirmArchiveOpen(true)}
              disabled={archiving}
            >
              <Archive className="h-4 w-4" /> {archiving ? 'Archiving…' : 'Archive account'}
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving…' : 'Save changes'}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
      <ConfirmDialog
        open={confirmArchiveOpen}
        onOpenChange={setConfirmArchiveOpen}
        title={`Archive "${account.name}"?`}
        description="This account must have a zero balance and no active payment routing. Ledger history remains preserved."
        confirmLabel="Archive account"
        variant="destructive"
        busy={archiving}
        onConfirm={archive}
      />
    </Dialog>
  );
}
