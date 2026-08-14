'use client';
import * as React from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import type { Role } from '@/lib/types';
import { ROLE_LABEL, rolesLabel } from '@/lib/rbac';

export function RoleMultiSelect({
  value,
  onChange,
  options,
  disabled,
  min = 1,
}: {
  value: Role[];
  onChange: (roles: Role[]) => void;
  options: Role[];
  disabled?: boolean;
  min?: number;
}) {
  function toggle(role: Role) {
    const next = value.includes(role)
      ? value.filter((r) => r !== role)
      : [...value, role];
    if (next.length < min) return; // never drop below the minimum
    onChange(next);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          className="min-w-[10rem] justify-between gap-2"
        >
          <span className="truncate">{rolesLabel(value)}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[13rem]">
        <DropdownMenuLabel>Assign roles</DropdownMenuLabel>
        {options.map((role) => {
          const active = value.includes(role);
          return (
            <DropdownMenuItem
              key={role}
              onSelect={(e) => {
                e.preventDefault();
                toggle(role);
              }}
              disabled={active && value.length <= min}
            >
              <div className="flex w-full items-center justify-between gap-3">
                <span>{ROLE_LABEL[role]}</span>
                {active && <Check className="h-4 w-4 text-primary" />}
              </div>
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <p className="px-2 py-1.5 text-xs leading-relaxed text-muted-foreground">
          Permissions are the union of every selected role.
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
