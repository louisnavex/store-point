'use client';

import * as React from 'react';

export interface StorefrontAdminTab {
  id: string;
  label: string;
  description?: string;
  badge?: string;
  content: React.ReactNode;
}

/**
 * Keyboard-accessible, deep-linkable sections for the storefront admin screen.
 * Panels stay mounted while hidden so unsaved settings survive tab switches.
 */
export function StorefrontAdminTabs({ tabs }: { tabs: StorefrontAdminTab[] }) {
  const [active, setActive] = React.useState(tabs[0]?.id ?? '');
  const buttons = React.useRef<Record<string, HTMLButtonElement | null>>({});

  React.useEffect(() => {
    const applyHash = () => {
      const hash = window.location.hash.replace(/^#/, '');
      if (tabs.some((tab) => tab.id === hash)) setActive(hash);
    };
    applyHash();
    window.addEventListener('hashchange', applyHash);
    return () => window.removeEventListener('hashchange', applyHash);
  }, [tabs]);

  function select(id: string) {
    setActive(id);
    if (window.location.hash !== `#${id}`) {
      window.history.replaceState(null, '', `#${id}`);
    }
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    const tab = tabs[next]!;
    select(tab.id);
    buttons.current[tab.id]?.focus();
  }

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="Storefront sections"
        className="scroll-thin flex gap-1 overflow-x-auto rounded-xl border bg-muted/50 p-1"
      >
        {tabs.map((tab, index) => {
          const selected = active === tab.id;
          return (
            <button
              key={tab.id}
              id={`tab-${tab.id}`}
              ref={(node) => {
                buttons.current[tab.id] = node;
              }}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls={`panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => select(tab.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={`inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                selected
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-background/60 hover:text-foreground'
              }`}
            >
              {tab.label}
              {tab.badge ? (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                    selected ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {tab.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {tabs.map((tab) => (
        <section
          key={tab.id}
          id={`panel-${tab.id}`}
          role="tabpanel"
          aria-labelledby={`tab-${tab.id}`}
          hidden={active !== tab.id}
          className="space-y-4 animate-fade-in"
        >
          {tab.description ? (
            <p className="text-sm text-muted-foreground">{tab.description}</p>
          ) : null}
          {tab.content}
        </section>
      ))}
    </div>
  );
}
