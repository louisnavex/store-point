'use client';

import * as React from 'react';
import { Search, Users, X } from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { Role } from '@/lib/types';
import { ROLE_LABEL } from '@/lib/rbac';
import { AddStaffDialog } from './add-staff-dialog';
import type { ExistingStaffCandidate } from './add-staff-form';
import { MembershipRow, MembershipRowActions } from './membership-row';

export interface StaffMemberItem {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  roles: Role[];
  active: boolean;
  isSelf: boolean;
  otherStoreNames: string[];
}

type StatusTab = 'all' | 'active' | 'suspended';

export function UsersClient({
  storeId,
  members,
  availableRoles,
  assignableUsers,
}: {
  storeId: string;
  members: StaffMemberItem[];
  availableRoles: Role[];
  assignableUsers: ExistingStaffCandidate[];
}) {
  const [query, setQuery] = React.useState('');
  const [status, setStatus] = React.useState<StatusTab>('all');

  const counts = React.useMemo(() => {
    let active = 0;
    let suspended = 0;
    for (const m of members) {
      if (m.active) active += 1;
      else suspended += 1;
    }
    return { all: members.length, active, suspended };
  }, [members]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return members.filter((m) => {
      if (status === 'active' && !m.active) return false;
      if (status === 'suspended' && m.active) return false;
      if (!q) return true;
      const roleLabels = m.roles.map((r) => ROLE_LABEL[r].toLowerCase()).join(' ');
      return (
        m.name.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        roleLabels.includes(q)
      );
    });
  }, [members, query, status]);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base tabular-nums">
              {filtered.length} member{filtered.length === 1 ? '' : 's'}
            </CardTitle>
            <CardDescription>
              Change a person&apos;s role to adjust what they can view or modify in this store.
            </CardDescription>
          </div>

          {members.length > 0 && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative w-full sm:w-56">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name, email, role…"
                  className="h-9 pl-9 pr-8"
                  aria-label="Search staff members"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                    aria-label="Clear staff search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="inline-flex rounded-lg border bg-muted/40 p-1">
                {(
                  [
                    { id: 'all', label: 'All', count: counts.all },
                    { id: 'active', label: 'Active', count: counts.active },
                    { id: 'suspended', label: 'Suspended', count: counts.suspended },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setStatus(item.id)}
                    className={`inline-flex h-8 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors sm:flex-initial ${
                      status === item.id
                        ? 'bg-background text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <span>{item.label}</span>
                    <span className="tabular-nums opacity-70">{item.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Users className="h-6 w-6" />}
              title={members.length === 0 ? 'No members yet' : 'No matching members'}
              description={
                members.length === 0
                  ? 'Add your first staff member to get started.'
                  : 'Try another name, email, or status filter.'
              }
              action={
                members.length === 0 ? (
                  <AddStaffDialog
                    storeId={storeId}
                    availableRoles={availableRoles}
                    existingUsers={assignableUsers}
                  />
                ) : undefined
              }
            />
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="divide-y md:hidden">
              {filtered.map((m) => (
                <div key={m.membershipId} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar name={m.name} size="sm" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 font-medium">
                          <span className="truncate">{m.name}</span>
                          {m.isSelf && <Badge variant="muted">You</Badge>}
                        </div>
                        <div className="truncate text-xs text-muted-foreground">{m.email}</div>
                        {m.otherStoreNames.length > 0 && (
                          <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                            Also in: {m.otherStoreNames.join(' · ')}
                          </div>
                        )}
                      </div>
                    </div>
                    {m.active ? (
                      <Badge variant="success" className="shrink-0">Active</Badge>
                    ) : (
                      <Badge variant="muted" className="shrink-0">Suspended</Badge>
                    )}
                  </div>

                  <div className="flex flex-col gap-2.5 pt-1">
                    <div>
                      <MembershipRow
                        membershipId={m.membershipId}
                        initialRoles={m.roles}
                        availableRoles={availableRoles}
                        disabled={m.isSelf && m.roles.includes('ROOT_ADMIN')}
                      />
                    </div>
                    <div className="flex justify-end">
                      <MembershipRowActions
                        membershipId={m.membershipId}
                        active={m.active}
                        self={m.isSelf}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((m) => (
                    <TableRow key={m.membershipId}>
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <Avatar name={m.name} size="sm" />
                          <div className="min-w-0">
                            <div className="font-medium">
                              {m.name}
                              {m.isSelf && <Badge variant="muted" className="ml-2">You</Badge>}
                            </div>
                            {m.otherStoreNames.length > 0 && (
                              <div className="truncate text-xs text-muted-foreground">
                                Also in: {m.otherStoreNames.join(' · ')}
                              </div>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{m.email}</TableCell>
                      <TableCell>
                        <MembershipRow
                          membershipId={m.membershipId}
                          initialRoles={m.roles}
                          availableRoles={availableRoles}
                          disabled={m.isSelf && m.roles.includes('ROOT_ADMIN')}
                        />
                      </TableCell>
                      <TableCell>
                        {m.active ? <Badge variant="success">Active</Badge> : <Badge variant="muted">Suspended</Badge>}
                      </TableCell>
                      <TableCell className="text-right">
                        <MembershipRowActions
                          membershipId={m.membershipId}
                          active={m.active}
                          self={m.isSelf}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
