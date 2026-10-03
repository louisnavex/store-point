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

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * Download the visible sales history as CSV. The heavy lifting lives in the
 * `/api/sales/export` route (permission-gated, streamed straight to disk), so
 * this only collects a date range and hands off to the browser.
 */
export function ExportSalesButton() {
  const [open, setOpen] = React.useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = React.useState(() => isoDaysAgo(29));
  const [to, setTo] = React.useState(today);

  const invalid = !from || !to || from > to;

  function download() {
    if (invalid) return;
    const params = new URLSearchParams({ from, to });
    window.location.assign(`/api/sales/export?${params.toString()}`);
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
          <DialogTitle>Export sales history</DialogTitle>
          <DialogDescription>
            Download live transactions in the selected date range as a CSV spreadsheet.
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
            <Label htmlFor="export-from">From</Label>
            <Input
              id="export-from"
              type="date"
              value={from}
              max={to}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="export-to">To</Label>
            <Input
              id="export-to"
              type="date"
              value={to}
              min={from}
              max={today}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
          {invalid && (
            <p className="text-xs text-destructive sm:col-span-2">
              Pick a valid range where “From” is on or before “To”.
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
