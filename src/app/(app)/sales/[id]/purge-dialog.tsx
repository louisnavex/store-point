'use client';
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { ShieldAlert, Trash2 } from 'lucide-react';
import { purgeSale } from './actions';

/**
 * Purge a mistaken sale record. Gated server-side to ROOT_ADMIN — a store
 * manager cannot wipe transactions. Requires a written reason, which is
 * stored on the record and in the immutable audit log.
 */
export function PurgeDialog({ saleId, receiptNumber }: { saleId: string; receiptNumber: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const reasonOk = reason.trim().length >= 4;

  async function submit() {
    if (!reasonOk || busy) return;
    setBusy(true);
    const fd = new FormData();
    fd.append('saleId', saleId);
    fd.append('reason', reason);
    const res = await purgeSale(null, fd);
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(`${receiptNumber} purged`);
    setOpen(false);
    router.push('/sales');
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="destructive" size="sm">
          <Trash2 className="h-4 w-4" /> Purge record
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2 className="h-4 w-4" /> Purge {receiptNumber}
          </DialogTitle>
          <DialogDescription>
            Removes the transaction from sales history, reports, dashboards, and cash-ups for every
            staff role, and returns unsold stock to inventory. The record itself is retained for
            administrator oversight.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex gap-2 rounded-md border border-amber-300/60 bg-amber-50/60 p-3 text-xs leading-relaxed text-amber-900 dark:bg-amber-950/20 dark:text-amber-200">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              This action is audited and cannot be undone. Only the platform administrator can
              purge — store managers cannot.
            </span>
          </div>
          <div>
            <Label htmlFor="purge-reason">Reason (required)</Label>
            <Textarea
              id="purge-reason"
              rows={3}
              value={reason}
              maxLength={500}
              placeholder="e.g. duplicate entry created at the till…"
              onChange={(event) => setReason(event.target.value)}
            />
            <p className="mt-1 text-[11px] text-muted-foreground">
              {reason.trim().length}/500 · minimum 4 characters
            </p>
          </div>
          <Button
            variant="destructive"
            className="w-full"
            disabled={busy || !reasonOk}
            onClick={() => void submit()}
          >
            {busy ? 'Purging…' : 'Purge sale permanently'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
