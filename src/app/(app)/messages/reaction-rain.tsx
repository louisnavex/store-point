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

/** Cleanup horizon for a drop; comfortably past the longest possible drop. */
const DROP_LIFETIME_MS = 3500;

/* ----------------------------------------------------------------------------
 * Session memory: a reaction celebration plays at most ONCE per browser
 * session, even across rerenders and remounts. Without this, every visit to
 * the page would re-rain every historical reaction the moment it scrolled
 * into view — visually exhausting. sessionStorage keeps it per-tab-session.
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
    // Trim to the most recent entries so storage stays bounded.
    sessionStorage.setItem(SESSION_KEY, JSON.stringify([...seen].slice(-600)));
  } catch {
    // Quota or storage disabled — in-memory set still dedupes this mount.
  }
}

function pairKey(emoji: string, userId: string) {
  return `${emoji}\u0000${userId}`;
}

/**
 * Falling-emoji overlay rendered inside a message. Absolutely positioned with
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

export interface ReactionRainController {
  /** Current falling drops; render via <ReactionRain drops={...} />. */
  drops: RainDrop[];
  /**
   * Feed every reaction update through here — on mount AND on each rerender.
   * Pairs never played before are QUEUED, then play when the host element is
   * in the viewport (immediately if it already is, on scroll-in otherwise).
   */
  observe: (reactions: Record<string, string[]>) => void;
  /** Fire rain immediately for a reaction the user is adding themselves. */
  celebrate: (emoji: string) => void;
  /** Record a pair as played so neither observe nor drain replays it. */
  markSeen: (emoji: string, userId: string) => void;
}

export interface ReactionRainOptions {
  /** Host element (the message) whose visibility gates deferred playback. */
  getElement: () => HTMLElement | null;
  /** Message height so drops fall past its bottom edge. */
  getHeight: () => number;
  /** Message id — remembers played pairs across rerenders for the session. */
  storageKey?: string;
  /**
   * Baseline (mount-time) filter: only pairs passing it queue as deferred
   * rain. Used so a message plays reactions sent TO its author, while other
   * people's old reactions stay silent instead of storming on every load.
   */
  baselineFilter?: (emoji: string, userId: string) => boolean;
}

/**
 * Controller for a message's reaction rain.
 *
 * Playback model:
 * - Own click → `celebrate` plays instantly (the user is looking at it).
 * - Live update while the message is on screen → plays within a frame.
 * - Reaction that arrived while the message was offscreen (mount baseline or
 *   rerender) → queues and plays the moment the message scrolls into view,
 *   once per browser session.
 */
export function useReactionRain({ getElement, getHeight, storageKey, baselineFilter }: ReactionRainOptions): ReactionRainController {
  const [drops, setDrops] = React.useState<RainDrop[]>([]);
  const idRef = React.useRef(0);
  const seenRef = React.useRef<Set<string> | null>(null);
  /** emoji -> userIds whose reaction has not played yet. */
  const pendingRef = React.useRef<Map<string, string[]>>(new Map());
  const intersectingRef = React.useRef(false);
  const timersRef = React.useRef<ReturnType<typeof setTimeout>[]>([]);
  const measureRef = React.useRef(getHeight);
  measureRef.current = getHeight;
  const elementRef = React.useRef(getElement);
  elementRef.current = getElement;
  const optionsRef = React.useRef({ storageKey, baselineFilter });
  optionsRef.current = { storageKey, baselineFilter };
  const drainRef = React.useRef<() => void>(() => {});

  React.useEffect(() => {
    const timers = timersRef.current;
    return () => timers.forEach((timer) => clearTimeout(timer));
  }, []);

  const spawn = React.useCallback((emoji: string, intensity: number) => {
    const count = Math.min(7 + intensity * 4, 18);
    const fall = Math.max(measureRef.current(), 60) + 24;
    const batch: RainDrop[] = Array.from({ length: count }, (_, index) => ({
      id: ++idRef.current,
      emoji,
      x: 4 + Math.random() * 92,
      size: 14 + Math.random() * 12,
      fall,
      duration: 1.3 + index * 0.05 + Math.random() * 0.6,
      delay: Math.random() * 0.35,
      sway: 6 + Math.random() * 16,
      swayDuration: 0.7 + Math.random() * 0.7,
    }));
    setDrops((prev) => [...prev, ...batch]);
    const timer = setTimeout(() => {
      setDrops((prev) => prev.filter((drop) => !batch.some((candidate) => candidate.id === drop.id)));
    }, DROP_LIFETIME_MS);
    timersRef.current.push(timer);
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

  // Playback gate: play queued rain when the message is in the viewport —
  // on mount if it already is, otherwise on the scroll that reveals it.
  React.useEffect(() => {
    const element = elementRef.current();
    if (!element || typeof IntersectionObserver === 'undefined') {
      const fallback = setTimeout(() => drainRef.current(), 50);
      return () => clearTimeout(fallback);
    }
    const observer = new IntersectionObserver(
      (entries) => {
        intersectingRef.current = entries.some((entry) => entry.isIntersecting);
        if (intersectingRef.current) drainRef.current();
      },
      { threshold: 0.3 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const observe = React.useCallback((reactions: Record<string, string[]>) => {
    const { storageKey: scope, baselineFilter: filter } = optionsRef.current;
    const session = sessionSeen();
    if (seenRef.current === null) {
      // Mount: seed what already exists. Old reactions on other people's
      // messages stay silent; reactions sent to this message's author queue
      // for playback when the message becomes visible.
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
      // Rerender/live update: anything not seen and not already queued is new.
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
    if (pendingRef.current.size > 0 && intersectingRef.current) drainRef.current();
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
