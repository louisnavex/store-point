'use client';

import * as React from 'react';

export interface RainDrop {
  id: number;
  emoji: string;
  /** Horizontal start position across the message, in percent. */
  x: number;
  /** Glyph size in px. */
  size: number;
  /** Total fall distance in px (message height + overhang). */
  fall: number;
  /** Seconds until the drop has fallen and faded out. */
  duration: number;
  /** Seconds before this drop starts falling. */
  delay: number;
  /** Horizontal sway amplitude in px. */
  sway: number;
  /** Seconds per sway cycle. */
  swayDuration: number;
}

export interface WorkspaceRainDrop {
  id: number;
  emoji: string;
  x: number;
  size: number;
  fall: number;
  duration: number;
  delay: number;
  sway: number;
  swayDuration: number;
}

/** Cleanup horizon for a drop; comfortably past the longest possible drop. */
const DROP_LIFETIME_MS = 3800;

/* ----------------------------------------------------------------------------
 * Session memory: a reaction celebration plays at most ONCE per browser
 * session, even across rerenders and remounts. Without this, every visit to
 * the page would re-rain every historical reaction the moment it scrolled
 * into view. sessionStorage keeps it per-tab-session.
 * -------------------------------------------------------------------------- */
const SESSION_KEY = 'sp-rain-played';
let sessionSeenCache: Set<string> | null = null;

function sessionSeen(): Set<string> {
  if (sessionSeenCache) return sessionSeenCache;
  sessionSeenCache = new Set<string>();
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (raw) {
      for (const entry of JSON.parse(raw) as string[]) sessionSeenCache.add(entry);
    }
  } catch {
    // Private mode / storage disabled — memory-only, still bounded per mount.
  }
  return sessionSeenCache;
}

function rememberPlayed(key: string) {
  const seen = sessionSeen();
  seen.add(key);
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify([...seen].slice(-600)));
  } catch {
    // Quota or storage disabled.
  }
}

function pairKey(emoji: string, userId: string) {
  return `${emoji}\u0000${userId}`;
}

/**
 * Falling-emoji overlay rendered inside a message bubble. Absolutely positioned with
 * pointer-events: none so it never interferes with the chat underneath.
 */
export function ReactionRain({ drops }: { drops: RainDrop[] }) {
  if (drops.length === 0) return null;
  return (
    <div className="reaction-rain" aria-hidden="true">
      {drops.map((drop) => (
        <span
          key={drop.id}
          className="reaction-rain__drop"
          style={
            {
              left: `${drop.x}%`,
              fontSize: `${drop.size}px`,
              animationDuration: `${drop.duration}s`,
              animationDelay: `${drop.delay}s`,
              '--reaction-fall': `${drop.fall}px`,
            } as React.CSSProperties
          }
        >
          <span
            className="reaction-rain__sway"
            style={{ animationDuration: `${drop.swayDuration}s`, '--reaction-sway': `${drop.sway}px` } as React.CSSProperties}
          >
            {drop.emoji}
          </span>
        </span>
      ))}
    </div>
  );
}

/**
 * Full workspace / conversation shower of emojis raining down across the chat panel.
 */
export function WorkspaceEmojiRain({ drops }: { drops: WorkspaceRainDrop[] }) {
  if (drops.length === 0) return null;
  return (
    <div className="workspace-rain" aria-hidden="true">
      {drops.map((drop) => (
        <span
          key={drop.id}
          className="workspace-rain__drop"
          style={
            {
              left: `${drop.x}%`,
              fontSize: `${drop.size}px`,
              animationDuration: `${drop.duration}s`,
              animationDelay: `${drop.delay}s`,
              '--workspace-fall': `${drop.fall}px`,
            } as React.CSSProperties
          }
        >
          <span
            className="workspace-rain__sway"
            style={{ animationDuration: `${drop.swayDuration}s`, '--workspace-sway': `${drop.sway}px` } as React.CSSProperties}
          >
            {drop.emoji}
          </span>
        </span>
      ))}
    </div>
  );
}

export function useWorkspaceRain(containerHeightRef?: React.RefObject<number>) {
  const [drops, setDrops] = React.useState<WorkspaceRainDrop[]>([]);
  const idRef = React.useRef(0);
  const timersRef = React.useRef<ReturnType<typeof setTimeout>[]>([]);

  React.useEffect(() => {
    const timers = timersRef.current;
    return () => timers.forEach(clearTimeout);
  }, []);

  const triggerRain = React.useCallback((emoji: string, count = 28) => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const fallHeight = (containerHeightRef?.current ?? 650) + 60;
    const batch: WorkspaceRainDrop[] = Array.from({ length: count }, (_, index) => ({
      id: ++idRef.current,
      emoji,
      x: 2 + Math.random() * 95,
      size: 20 + Math.random() * 18,
      fall: fallHeight,
      duration: 1.8 + (index / count) * 0.4 + Math.random() * 0.8,
      delay: Math.random() * 0.65,
      sway: 16 + Math.random() * 20,
      swayDuration: 0.8 + Math.random() * 0.7,
    }));

    setDrops((prev) => [...prev, ...batch]);
    const timer = setTimeout(() => {
      setDrops((prev) => prev.filter((d) => !batch.some((b) => b.id === d.id)));
    }, DROP_LIFETIME_MS);
    timersRef.current.push(timer);
  }, [containerHeightRef]);

  return { drops, triggerRain };
}

/**
 * Checks if a string contains celebration or team-ops emojis so sent messages
 * and incoming reactions rain smoothly across the conversation.
 */
const CELEBRATION_REGEX = /(🎉|🥳|🔥|❤️|🚀|👏|🍾|🎊|💯|🤩|✨|🍻|🙌|🏆|💖|🎈|👍|✅|🙏|⭐|📦|💰|⚡|🫡|🤝)/u;

export function getCelebrationEmoji(text: string, customEmojis: string[] = []): string | null {
  const match = text.match(CELEBRATION_REGEX);
  if (match) return match[1];
  if (customEmojis.length === 0) return null;
  const sorted = [...customEmojis]
    .map((emoji) => emoji.trim())
    .filter((emoji) => emoji.length > 0)
    .sort((a, b) => b.length - a.length);
  for (const emoji of sorted) {
    if (text.includes(emoji)) return emoji;
  }
  return null;
}

export interface ReactionRainController {
  drops: RainDrop[];
  observe: (reactions: Record<string, string[]>) => void;
  celebrate: (emoji: string) => void;
  markSeen: (emoji: string, userId: string) => void;
}

export interface ReactionRainOptions {
  getElement: () => HTMLElement | null;
  getHeight: () => number;
  storageKey?: string;
  baselineFilter?: (emoji: string, userId: string) => boolean;
  onRainTrigger?: (emoji: string) => void;
}

export function useReactionRain({
  getElement,
  getHeight,
  storageKey,
  baselineFilter,
  onRainTrigger,
}: ReactionRainOptions): ReactionRainController {
  const [drops, setDrops] = React.useState<RainDrop[]>([]);
  const idRef = React.useRef(0);
  const seenRef = React.useRef<Set<string> | null>(null);
  const pendingRef = React.useRef<Map<string, string[]>>(new Map());
  const intersectingRef = React.useRef(false);
  const timersRef = React.useRef<ReturnType<typeof setTimeout>[]>([]);
  const measureRef = React.useRef(getHeight);
  measureRef.current = getHeight;
  const elementRef = React.useRef(getElement);
  elementRef.current = getElement;
  const optionsRef = React.useRef({ storageKey, baselineFilter, onRainTrigger });
  optionsRef.current = { storageKey, baselineFilter, onRainTrigger };
  const drainRef = React.useRef<() => void>(() => {});

  React.useEffect(() => {
    const timers = timersRef.current;
    return () => timers.forEach(clearTimeout);
  }, []);

  const spawn = React.useCallback((emoji: string, intensity: number) => {
    const count = Math.min(8 + intensity * 4, 20);
    const fall = Math.max(measureRef.current(), 60) + 30;
    const batch: RainDrop[] = Array.from({ length: count }, (_, index) => ({
      id: ++idRef.current,
      emoji,
      x: 3 + Math.random() * 94,
      size: 15 + Math.random() * 14,
      fall,
      duration: 1.4 + index * 0.05 + Math.random() * 0.6,
      delay: Math.random() * 0.35,
      sway: 8 + Math.random() * 16,
      swayDuration: 0.7 + Math.random() * 0.7,
    }));
    setDrops((prev) => [...prev, ...batch]);
    const timer = setTimeout(() => {
      setDrops((prev) => prev.filter((drop) => !batch.some((candidate) => candidate.id === drop.id)));
    }, DROP_LIFETIME_MS);
    timersRef.current.push(timer);

    optionsRef.current.onRainTrigger?.(emoji);
  }, []);

  const drain = React.useCallback(() => {
    const pending = pendingRef.current;
    const seen = seenRef.current;
    if (pending.size === 0 || !seen) return;
    for (const [emoji, users] of pending) {
      spawn(emoji, users.length);
      for (const userId of users) {
        seen.add(pairKey(emoji, userId));
        const { storageKey: scope } = optionsRef.current;
        if (scope) rememberPlayed(`${scope}:${pairKey(emoji, userId)}`);
      }
    }
    pending.clear();
  }, [spawn]);
  drainRef.current = drain;

  // Visibility check: immediate viewport check + IntersectionObserver
  React.useEffect(() => {
    const element = elementRef.current();
    if (!element) {
      const fallback = setTimeout(() => drainRef.current(), 60);
      return () => clearTimeout(fallback);
    }

    const checkDirectVisibility = () => {
      try {
        const rect = element.getBoundingClientRect();
        if (rect.top < window.innerHeight && rect.bottom > 0) {
          intersectingRef.current = true;
          drainRef.current();
        }
      } catch {
        // Fallback
      }
    };

    checkDirectVisibility();

    if (typeof IntersectionObserver === 'undefined') {
      const fallback = setTimeout(() => drainRef.current(), 60);
      return () => clearTimeout(fallback);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const isVisible = entries.some((entry) => entry.isIntersecting);
        if (isVisible) {
          intersectingRef.current = true;
          drainRef.current();
        }
      },
      { threshold: [0, 0.05, 0.2] },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const observe = React.useCallback((reactions: Record<string, string[]>) => {
    const { storageKey: scope, baselineFilter: filter } = optionsRef.current;
    const session = sessionSeen();
    if (seenRef.current === null) {
      seenRef.current = new Set<string>();
      for (const [emoji, users] of Object.entries(reactions)) {
        for (const userId of users) {
          const pair = pairKey(emoji, userId);
          if (session.has(scope ? `${scope}:${pair}` : pair)) {
            seenRef.current.add(pair);
            continue;
          }
          if (filter && !filter(emoji, userId)) {
            seenRef.current.add(pair);
            continue;
          }
          const list = pendingRef.current.get(emoji) ?? [];
          if (!list.includes(userId)) list.push(userId);
          pendingRef.current.set(emoji, list);
        }
      }
    } else {
      const seen = seenRef.current;
      for (const [emoji, users] of Object.entries(reactions)) {
        for (const userId of users) {
          const pair = pairKey(emoji, userId);
          if (seen.has(pair)) continue;
          const list = pendingRef.current.get(emoji) ?? [];
          if (list.includes(userId)) continue;
          list.push(userId);
          pendingRef.current.set(emoji, list);
        }
      }
    }

    // Check visibility if element is currently rendered
    const el = elementRef.current();
    if (el) {
      const rect = el.getBoundingClientRect();
      if (rect.top < window.innerHeight && rect.bottom > 0) {
        intersectingRef.current = true;
      }
    }

    if (pendingRef.current.size > 0 && intersectingRef.current) {
      drainRef.current();
    }
  }, []);

  const celebrate = React.useCallback((emoji: string) => {
    spawn(emoji, 1);
  }, [spawn]);

  const markSeen = React.useCallback((emoji: string, userId: string) => {
    const pair = pairKey(emoji, userId);
    seenRef.current?.add(pair);
    const list = pendingRef.current.get(emoji);
    if (list) {
      const next = list.filter((id) => id !== userId);
      if (next.length > 0) pendingRef.current.set(emoji, next);
      else pendingRef.current.delete(emoji);
    }
    const { storageKey: scope } = optionsRef.current;
    if (scope) rememberPlayed(`${scope}:${pair}`);
  }, []);

  return { drops, observe, celebrate, markSeen };
}
