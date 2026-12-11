'use client';

import type { HeroAgent } from '@data/hero-agents';
import AgentLogoMark from '@web-components/content/AgentLogoMark';
import { useEffect, useState } from 'react';

const ROTATION_MS = 2400;

/**
 * The headline with the agent swapping in its last words.
 *
 * Every name sits in the same grid cell, so the cell is as wide as the longest
 * name and the line never jumps. Assistive technology and crawlers get the
 * whole sentence once, in `title`; the moving part is hidden from them, so a
 * screen reader does not announce a new headline every few seconds.
 */
export default function HomeHeroAgentTitle({
  agents,
  lead,
  title,
}: {
  agents: readonly Pick<HeroAgent, 'logo' | 'name'>[];
  lead: string;
  title: string;
}): React.ReactElement {
  const [activeIndex, setActiveIndex] = useState(0);

  // use-effect-audit: ignore timer that rotates the agent name; cleared on unmount
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const intervalId = window.setInterval(() => {
      setActiveIndex((index) => (index + 1) % agents.length);
    }, ROTATION_MS);

    return () => window.clearInterval(intervalId);
  }, [agents.length]);

  return (
    <>
      <span className="sr-only">{title}</span>
      <span aria-hidden="true">
        {lead}{' '}
        <span className="inline-grid align-baseline">
          {agents.map((agent, index) => (
            <span
              className="col-start-1 row-start-1 inline-flex items-center justify-center gap-[0.22em] transition-[opacity,transform] duration-500 ease-out motion-reduce:transition-none"
              key={agent.name}
              style={{
                opacity: index === activeIndex ? 1 : 0,
                transform:
                  index === activeIndex ? 'none' : 'translateY(0.25em)',
              }}
            >
              <AgentLogoMark
                className="size-[0.78em] shrink-0"
                logo={agent.logo}
              />
              <span>{agent.name}</span>
            </span>
          ))}
        </span>
      </span>
    </>
  );
}
