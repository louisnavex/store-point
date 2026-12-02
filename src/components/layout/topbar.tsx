'use client';
import * as React from 'react';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown, LogOut, Cloud, CloudOff, CheckCircle2, LayoutGrid, Menu, Search } from 'lucide-react';
import { ThemeToggle } from '@/components/theme-toggle';
import { useMobileNav } from './mobile-nav-context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import { Avatar } from '@/components/ui/avatar';
import type { Role } from '@/lib/types';
import { rolesLabel } from '@/lib/rbac';

interface Membership {
  storeId: string;
  storeName: string;
  role: Role;
  roles: Role[];
}

export function Topbar({
  user,
  memberships,
  activeStoreId,
  activeRoles,
  isMultiStore,
  syncStatus,
  unreadMessages = 0,
}: {
  user: { name: string; email: string };
  memberships: Membership[];
  activeStoreId: string;
  activeRoles: Role[];
  isMultiStore: boolean;
  syncStatus: { state: 'online' | 'offline'; pending: number };
  unreadMessages?: number;
}) {
  const router = useRouter();
  const mobileNav = useMobileNav();
  const [poster, setPoster] = useState(syncStatus);
  const [storeQuery, setStoreQuery] = useState('');

  useEffect(() => {
    let mounted = true;
    async function poll() {
      try {
        const r = await fetch('/api/sync-status', { cache: 'no-store' });
        if (!r.ok) return;
        const data = await r.json();
        if (mounted) setPoster({ state: data.state, pending: data.pending });
      } catch {
        /* ignore */
      }
    }
    poll();
    const id = setInterval(poll, 7000);
    return () => {
      mounted = false;
      clearInterval(id);
    };
  }, []);

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  }

  async function switchStore(storeId: string) {
    await fetch('/api/stores/switch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ storeId }),
    });
    router.refresh();
  }

  const activeStore = memberships.find((m) => m.storeId === activeStoreId);

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur md:gap-3 md:px-6">
      {/* Mobile: drawer toggle + store name */}
      <div className="flex min-w-0 flex-1 items-center gap-2 md:hidden">
        {mobileNav && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => mobileNav.setOpen(true)}
            className="relative -ml-1 h-10 w-10 shrink-0"
            aria-label={unreadMessages > 0 ? `Open navigation menu (${unreadMessages} unread messages)` : 'Open navigation menu'}
          >
            <Menu className="h-5 w-5" />
            {unreadMessages > 0 && (
              <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-primary ring-2 ring-background" aria-hidden="true" />
            )}
          </Button>
        )}
        <span className="min-w-0 truncate text-sm font-semibold">
          {activeStore?.storeName ?? 'Store'}
        </span>
      </div>

      <div className="ml-auto flex items-center gap-1.5 md:gap-2">
        <ThemeToggle className="flex h-9 w-9 items-center justify-center p-0 sm:h-8 sm:w-8" />

        {/* Sync status */}
        <Badge
          variant={poster.state === 'online' ? 'success' : 'warning'}
          className="hidden text-xs sm:inline-flex"
        >
          {poster.state === 'online' ? (
            <>
              <Cloud className="mr-1 h-3 w-3" /> Synced
            </>
          ) : (
            <>
              <CloudOff className="mr-1 h-3 w-3" /> Offline · {poster.pending}
            </>
          )}
        </Badge>
        {/* Mobile sync dot */}
        <span
          role="status"
          aria-label={poster.state === 'online' ? 'Cloud synced' : `Offline · ${poster.pending} changes queued`}
          className={`inline-flex h-2.5 w-2.5 rounded-full sm:hidden ${poster.state === 'online' ? 'bg-success' : 'bg-amber-500 animate-pulse'}`}
        />

        {/* Store display: dropdown for multi-store, plain text for single-store */}
        {isMultiStore ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-9 gap-1 px-2.5 sm:h-8 md:gap-2 md:px-3">
                <span className="hidden text-[10px] text-muted-foreground sm:inline">Store:</span>
                <span className="max-w-[6rem] truncate text-xs font-medium md:max-w-[10rem] md:text-sm">
                  {activeStore?.storeName ?? '—'}
                </span>
                <ChevronDown className="h-3.5 w-3.5 opacity-70" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[15rem] md:min-w-[17rem]">
              <DropdownMenuLabel>Switch store</DropdownMenuLabel>
              {memberships.length > 4 && (
                <div className="px-2 pb-2" onKeyDown={(e) => e.stopPropagation()}>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      value={storeQuery}
                      onChange={(e) => setStoreQuery(e.target.value)}
                      placeholder="Filter stores…"
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                </div>
              )}
              <DropdownMenuSeparator />
              <div className="max-h-64 overflow-y-auto scroll-thin">
                {memberships.length === 0 && (
                  <div className="px-2 py-3 text-sm text-muted-foreground">No stores yet.</div>
                )}
                {memberships
                  .filter((m) =>
                    !storeQuery.trim()
                      ? true
                      : m.storeName.toLowerCase().includes(storeQuery.trim().toLowerCase()),
                  )
                  .map((m) => (
                    <DropdownMenuItem key={m.storeId} onClick={() => switchStore(m.storeId)}>
                      <div className="flex w-full items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium">{m.storeName}</div>
                          <div className="text-xs text-muted-foreground">{rolesLabel(m.roles)}</div>
                        </div>
                        {m.storeId === activeStoreId && <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />}
                      </div>
                    </DropdownMenuItem>
                  ))}
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href="/stores" className="flex items-center gap-2 font-medium">
                  <LayoutGrid className="h-4 w-4 text-muted-foreground" />
                  All stores overview
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Badge variant="secondary" className="h-9 max-w-[7.5rem] px-3 text-xs font-medium sm:h-8 sm:max-w-[10rem]">
            <span className="truncate">{activeStore?.storeName ?? '—'}</span>
          </Badge>
        )}

        {/* User menu */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-9 gap-1.5 px-2 sm:h-8 md:gap-2">
              <Avatar name={user.name} size="xs" className="md:hidden" />
              <Avatar name={user.name} size="sm" className="hidden md:inline-flex" />
              <div className="hidden text-left sm:block">
                <div className="text-xs font-semibold leading-none">{user.name}</div>
                <div className="text-[10px] leading-none text-muted-foreground">{rolesLabel(activeRoles)}</div>
              </div>
              <ChevronDown className="hidden h-3.5 w-3.5 opacity-70 sm:block" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>{user.email}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={logout}>
              <LogOut className="mr-2 h-4 w-4" /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
