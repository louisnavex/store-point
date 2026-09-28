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
   * Feed every reaction update through here. The first call seeds a baseline
   * (pre-existing reactions never rain on mount); afterwards any *new*
   * emoji/user pair — your own click or someone else's — rains exactly once.
   */
  observe: (reactions: Record<string, string[]>) => void;
  /** Fire rain immediately for a reaction the user is about to add. */
  celebrate: (emoji: string) => void;
  /** Record a pair as already-celebrated so the follow-up refresh stays quiet. */
  markSeen: (emoji: string, userId: string) => void;
}

/**
 * Controller for a message's reaction rain.
 *
 * `getHeight` should return the message element's height so drops fall all the
 * way past its bottom edge; it is read at spawn time and kept in a ref so the
 * returned callbacks stay referentially stable.
 */
export function useReactionRain(getHeight: () => number): ReactionRainController {
  const [drops, setDrops] = React.useState<RainDrop[]>([]);
  const idRef = React.useRef(0);
  const seenRef = React.useRef<Set<string> | null>(null);
  const timersRef = React.useRef<ReturnType<typeof setTimeout>[]>([]);
  const measureRef = React.useRef(getHeight);
  measureRef.current = getHeight;

  React.useEffect(() => {
    const timers = timersRef.current;
    return () => timers.forEach((timer) => clearTimeout(timer));
  }, []);

  const key = (emoji: string, userId: string) => `${emoji}\u0000${userId}`;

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

  const observe = React.useCallback((reactions: Record<string, string[]>) => {
    if (seenRef.current === null) {
      // Baseline: reactions that already exist when the message mounts.
      const baseline = new Set<string>();
      for (const [emoji, users] of Object.entries(reactions)) {
        for (const userId of users) baseline.add(key(emoji, userId));
      }
      seenRef.current = baseline;
      return;
    }
    const seen = seenRef.current;
    const freshByEmoji = new Map<string, number>();
    for (const [emoji, users] of Object.entries(reactions)) {
      for (const userId of users) {
        const pair = key(emoji, userId);
        if (seen.has(pair)) continue;
        seen.add(pair);
        freshByEmoji.set(emoji, (freshByEmoji.get(emoji) ?? 0) + 1);
      }
    }
    for (const [emoji, amount] of freshByEmoji) spawn(emoji, amount);
  }, [spawn]);

  const celebrate = React.useCallback((emoji: string) => {
    spawn(emoji, 1);
  }, [spawn]);

  const markSeen = React.useCallback((emoji: string, userId: string) => {
    seenRef.current?.add(key(emoji, userId));
  }, []);

  return { drops, observe, celebrate, markSeen };
}
