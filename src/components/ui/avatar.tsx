import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Deterministic palette. Classes are written out in full so Tailwind's JIT
 * scanner keeps them; hashing a name to an index gives every person a stable
 * colour without storing anything.
 */
const PALETTE = [
  'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
  'bg-teal-500/15 text-teal-700 dark:text-teal-300',
  'bg-orange-500/15 text-orange-700 dark:text-orange-300',
] as const;

/** First letters of up to two words — "Ada Lovelace" → "AL", "Bolt" → "BO". */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

export function avatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return PALETTE[hash % PALETTE.length]!;
}

const SIZES = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-7 w-7 text-[11px]',
  md: 'h-9 w-9 text-sm',
  lg: 'h-10 w-10 text-base',
  xl: 'h-12 w-12 text-lg',
} as const;

export type AvatarSize = keyof typeof SIZES;

/**
 * A round initials chip used as a "chat head" throughout messaging. Pass the
 * person's (or channel's) display name; the initials and colour are derived.
 */
export function Avatar({
  name,
  size = 'md',
  className,
  title,
  square = false,
}: {
  name: string;
  size?: AvatarSize;
  className?: string;
  /** Native tooltip; defaults to the full name so initials-only UIs stay clear. */
  title?: string;
  square?: boolean;
}) {
  return (
    <span
      role="img"
      aria-label={name}
      title={title ?? name}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center font-semibold leading-none',
        square ? 'rounded-md' : 'rounded-full',
        SIZES[size],
        avatarColor(name || '?'),
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}
