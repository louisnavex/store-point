'use client';

import * as React from 'react';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  CalendarClock,
  Edit3,
  Mail,
  Phone,
  Receipt,
  Search,
  ShoppingBag,
  Trash2,
  User2,
  X,
} from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { FormLabel } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { cn, formatDate, formatMoney } from '@/lib/utils';
import type { CustomerSaleSummary, CustomerWithStats } from '@/lib/db/repositories/customers.repo';
import { deleteCustomer, updateCustomer } from './actions';
import { AddCustomerDialog } from './add-customer-dialog';

interface Props {
  customers: CustomerWithStats[];
  recentSales: Record<string, CustomerSaleSummary[]>;
  currency: string;
  currencySymbol?: string;
  canWrite: boolean;
}

export function CustomersClient({
  customers,
  recentSales,
  currency,
  currencySymbol,
  canWrite,
}: Props) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [segment, setSegment] = useState<'all' | 'repeat' | 'new'>('all');
  const [selected, setSelected] = useState<CustomerWithStats | null>(null);
  const [editing, setEditing] = useState<CustomerWithStats | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CustomerWithStats | null>(null);
  const [deleting, setDeleting] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return customers.filter((c) => {
      if (segment === 'repeat' && c.orderCount < 2) return false;
      if (segment === 'new' && c.orderCount > 0) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.notes.toLowerCase().includes(q)
      );
    });
  }, [customers, query, segment]);

  const totalLifetimeCents = useMemo(
    () => filtered.reduce((sum, c) => sum + c.totalSpentCents, 0),
    [filtered],
  );
  const repeatCount = useMemo(() => customers.filter((c) => c.orderCount >= 2).length, [customers]);
  const noOrderCount = useMemo(() => customers.filter((c) => c.orderCount === 0).length, [customers]);

  async function confirmDelete() {
    if (!pendingDelete) return;
    const customer = pendingDelete;
    setDeleting(true);
    const res = await deleteCustomer(customer.id);
    setDeleting(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setPendingDelete(null);
    toast.success(`${customer.name} removed`);
    if (selected?.id === customer.id) setSelected(null);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      {/* Search & Segment Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, phone, email, notes…"
            className="h-10 pl-9 pr-8"
            aria-label="Search customers"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="scroll-thin flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {[
            { id: 'all' as const, label: `All (${customers.length})` },
            { id: 'repeat' as const, label: `Repeat (${repeatCount})` },
            { id: 'new' as const, label: `No orders (${noOrderCount})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSegment(tab.id)}
              className={cn(
                'inline-flex h-10 shrink-0 items-center rounded-lg border px-3 text-xs font-medium tabular-nums whitespace-nowrap transition-colors',
                segment === tab.id
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Filtered Summary Strip */}
      {customers.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">
            Showing <strong className="text-foreground">{filtered.length}</strong> customer
            {filtered.length === 1 ? '' : 's'} · Total recorded spend{' '}
            <strong className="text-foreground">{formatMoney(totalLifetimeCents, currency, currencySymbol)}</strong>
          </span>
          <span>Walk-in receipts don&apos;t require a profile.</span>
        </div>
      )}

      {filtered.length === 0 ? (
        <Card>
          <CardContent className="p-6">
            <EmptyState
              icon={<User2 className="h-6 w-6" />}
              title={customers.length === 0 ? 'No customers yet' : 'No matching customers'}
              description={
                customers.length === 0
                  ? canWrite
                    ? 'Add your first customer to track contact details and purchase history.'
                    : 'Customers added by staff or managers will appear here.'
                  : 'Try clearing the search query or switching customer segments.'
              }
              action={customers.length === 0 && canWrite ? <AddCustomerDialog /> : undefined}
            />
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Mobile Cards */}
          <div className="grid gap-3 md:hidden">
            {filtered.map((c) => (
              <Card key={c.id} className="overflow-hidden">
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setSelected(c)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <Avatar name={c.name} size="md" className="shrink-0" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold">{c.name}</div>
                        <div className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                          {c.orderCount} order{c.orderCount === 1 ? '' : 's'} ·{' '}
                          <span className="font-semibold text-foreground">
                            {formatMoney(c.totalSpentCents, currency, currencySymbol)}
                          </span>
                        </div>
                      </div>
                    </button>
                    {c.orderCount >= 2 && (
                      <Badge variant="success" className="shrink-0 text-[10px]">
                        Repeat
                      </Badge>
                    )}
                  </div>

                  {(c.phone || c.email || c.notes) && (
                    <div className="mt-3 space-y-1 border-t pt-2.5 text-xs text-muted-foreground">
                      {c.phone && (
                        <a href={`tel:${c.phone}`} className="flex items-center gap-2 hover:text-foreground">
                          <Phone className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{c.phone}</span>
                        </a>
                      )}
                      {c.email && (
                        <a href={`mailto:${c.email}`} className="flex items-center gap-2 hover:text-foreground">
                          <Mail className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{c.email}</span>
                        </a>
                      )}
                      {c.notes && <p className="line-clamp-2 pt-0.5 text-foreground/80">{c.notes}</p>}
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-2.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-10 flex-1 text-xs"
                      onClick={() => setSelected(c)}
                    >
                      <Receipt className="h-3.5 w-3.5" /> History
                    </Button>
                    {canWrite && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-10 px-3 text-xs"
                          onClick={() => setEditing(c)}
                        >
                          <Edit3 className="h-3.5 w-3.5" /> Edit
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-10 w-10 text-muted-foreground hover:text-destructive"
                          onClick={() => setPendingDelete(c)}
                          aria-label={`Remove ${c.name}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Desktop Table */}
          <Card className="hidden md:block">
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Customer</TableHead>
                    <TableHead>Contact</TableHead>
                    <TableHead className="text-right">Orders</TableHead>
                    <TableHead className="text-right">Lifetime spend</TableHead>
                    <TableHead className="hidden lg:table-cell">Last purchase</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <button
                          type="button"
                          onClick={() => setSelected(c)}
                          className="flex items-center gap-3 text-left hover:underline"
                        >
                          <Avatar name={c.name} size="sm" />
                          <div className="min-w-0">
                            <div className="font-medium">{c.name}</div>
                            {c.notes && (
                              <div className="max-w-xs truncate text-xs font-normal text-muted-foreground">
                                {c.notes}
                              </div>
                            )}
                          </div>
                        </button>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {[c.phone, c.email].filter(Boolean).join(' · ') || '—'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {c.orderCount > 0 ? c.orderCount : <span className="text-muted-foreground">0</span>}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {c.totalSpentCents > 0 ? (
                          formatMoney(c.totalSpentCents, currency, currencySymbol)
                        ) : (
                          <span className="font-normal text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden text-xs tabular-nums text-muted-foreground lg:table-cell">
                        {c.lastOrderAt ? formatDate(c.lastOrderAt) : '—'}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="sm" onClick={() => setSelected(c)}>
                            <Receipt className="h-3.5 w-3.5" /> History
                          </Button>
                          {canWrite && (
                            <>
                              <Button variant="ghost" size="sm" onClick={() => setEditing(c)}>
                                <Edit3 className="h-3.5 w-3.5" /> Edit
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-muted-foreground hover:text-destructive"
                                onClick={() => setPendingDelete(c)}
                                aria-label={`Remove ${c.name}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}

      {/* Customer Detail & Purchase History Dialog */}
      <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="sm:max-w-lg">
          {selected && (
            <>
              <DialogHeader>
                <div className="flex items-center gap-3">
                  <Avatar name={selected.name} size="md" />
                  <div className="min-w-0">
                    <DialogTitle className="truncate">{selected.name}</DialogTitle>
                    <DialogDescription className="text-xs">
                      {[selected.phone, selected.email].filter(Boolean).join(' · ') || 'No contact info saved'}
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>

              <div className="grid grid-cols-3 gap-2 rounded-lg border bg-muted/20 p-3 text-center">
                <div>
                  <div className="text-[11px] text-muted-foreground">Orders</div>
                  <div className="mt-0.5 text-base font-semibold tabular-nums">{selected.orderCount}</div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">Total spend</div>
                  <div className="mt-0.5 text-base font-semibold tabular-nums">
                    {formatMoney(selected.totalSpentCents, currency, currencySymbol)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">Last visit</div>
                  <div className="mt-0.5 text-xs font-medium tabular-nums">
                    {selected.lastOrderAt ? formatDate(selected.lastOrderAt) : '—'}
                  </div>
                </div>
              </div>

              {selected.notes && (
                <div className="rounded-lg border bg-background p-3 text-xs">
                  <div className="mb-1 font-semibold text-muted-foreground">Notes</div>
                  <p className="whitespace-pre-wrap text-foreground">{selected.notes}</p>
                </div>
              )}

              <div>
                <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <ShoppingBag className="h-3.5 w-3.5" /> Recent purchases
                </h4>
                {(recentSales[selected.id] ?? []).length === 0 ? (
                  <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                    No receipts linked to this customer yet.
                  </p>
                ) : (
                  <div className="max-h-60 divide-y overflow-y-auto rounded-lg border scroll-thin">
                    {(recentSales[selected.id] ?? []).map((sale) => (
                      <Link
                        key={sale.id}
                        href={`/sales/${sale.id}`}
                        onClick={() => setSelected(null)}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm transition-colors hover:bg-muted/40"
                      >
                        <div className="min-w-0">
                          <div className="font-medium">{sale.receiptNumber}</div>
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <CalendarClock className="h-3 w-3" />
                            <span>{new Date(sale.createdAt).toLocaleString()}</span>
                            <span>·</span>
                            <span className="capitalize">{sale.paymentMethod}</span>
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="font-semibold tabular-nums">
                            {formatMoney(sale.totalCents, currency, currencySymbol)}
                          </div>
                          {sale.status !== 'completed' && (
                            <span className="text-[10px] font-medium text-destructive">
                              {sale.status.replace('_', ' ')}
                            </span>
                          )}
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              <DialogFooter className="gap-2">
                {canWrite && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      const current = selected;
                      setSelected(null);
                      setEditing(current);
                    }}
                  >
                    <Edit3 className="h-4 w-4" /> Edit profile
                  </Button>
                )}
                <Button type="button" onClick={() => setSelected(null)}>
                  Done
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit Customer Dialog */}
      <EditCustomerDialog
        customer={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          router.refresh();
        }}
      />

      {/* Confirm Customer Removal Dialog */}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title={pendingDelete ? `Remove ${pendingDelete.name}?` : 'Remove customer?'}
        description="This customer will be removed from active customers. Past sales receipts and financial history remain intact."
        confirmLabel="Remove customer"
        variant="destructive"
        busy={deleting}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

function EditCustomerDialog({
  customer,
  onClose,
  onSaved,
}: {
  customer: CustomerWithStats | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  React.useEffect(() => {
    if (customer) {
      setName(customer.name);
      setPhone(customer.phone);
      setEmail(customer.email);
      setNotes(customer.notes);
    }
  }, [customer]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!customer || saving) return;
    setSaving(true);
    const res = await updateCustomer({
      id: customer.id,
      name,
      phone,
      email,
      notes,
    });
    setSaving(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(`Updated "${name.trim()}"`);
    onSaved();
  }

  return (
    <Dialog open={Boolean(customer)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit customer</DialogTitle>
          <DialogDescription>Update contact details and preferences.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <div>
            <FormLabel required>Name</FormLabel>
            <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
          </div>
          <div>
            <FormLabel>Phone</FormLabel>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} />
          </div>
          <div>
            <FormLabel>Email</FormLabel>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} />
          </div>
          <div>
            <FormLabel>Notes</FormLabel>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
          </div>
          <DialogFooter className="pt-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !name.trim()}>
              {saving ? 'Saving…' : 'Save changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
