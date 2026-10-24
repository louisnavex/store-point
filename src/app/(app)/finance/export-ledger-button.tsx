'use client';

import * as React from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

function daysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString().slice(0, 10);
}

export function ExportLedgerButton({
  accountId,
  accountName,
}: {
  accountId?: string;
  accountName?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = React.useState(() => daysAgo(29));
  const [to, setTo] = React.useState(today);
  const invalid = !from || !to || from > to || to > today;

  function download() {
    if (invalid) return;
    const params = new URLSearchParams({ from, to });
    if (accountId) params.set('accountId', accountId);
    window.location.assign(`/api/finance/export?${params.toString()}`);
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Download className="h-4 w-4" /> Export CSV
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{accountName ? 'Export account statement' : 'Export finance ledger'}</DialogTitle>
          <DialogDescription>
            Download posted ledger lines{accountName ? ` for ${accountName}` : ''} in the selected date range.
            Transfers include both account entries.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            download();
          }}
          className="grid gap-4 sm:grid-cols-2"
        >
          <div className="grid gap-2">
            <Label htmlFor="finance-export-from">From</Label>
            <Input
              id="finance-export-from"
              type="date"
              value={from}
              max={to}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="finance-export-to">To</Label>
            <Input
              id="finance-export-to"
              type="date"
              value={to}
              min={from}
              max={today}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
          {invalid && (
            <p className="text-xs text-destructive sm:col-span-2">
              Choose a valid range ending today or earlier.
            </p>
          )}
          <DialogFooter className="sm:col-span-2">
            <Button type="submit" disabled={invalid}>
              <Download className="h-4 w-4" /> Download CSV
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
