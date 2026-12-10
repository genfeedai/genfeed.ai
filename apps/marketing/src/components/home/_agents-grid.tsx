'use client';

import { cn } from '@genfeedai/helpers';
import type { HomeAgentItem } from '@props/website/home.props';
import { Badge } from '@ui/primitives/badge';
import { GridFrameCell, GridFrameRow } from '@ui/primitives/grid-frame';
import { Text } from '@ui/typography/text';
import AgentClientLogo from '@web-components/content/AgentClientLogo';
import Link from 'next/link';
import { useRef } from 'react';
import { useSceneLoop } from './_scene-loop';

/** How long each agent shows as connected before the next one does. */
const STEP_MS = 1400;

interface HomeAgentsGridProps {
  connected: string;
  items: readonly HomeAgentItem[];
}

/**
 * The agent families, each linking to its install page. While the grid is on
 * screen, the agents connect one after another; at rest none is marked, so
 * the list reads as the plain choice it is.
 */
export default function HomeAgentsGrid({
  connected,
  items,
}: HomeAgentsGridProps): React.ReactElement {
  const gridRef = useRef<HTMLDivElement>(null);
  const durations = items.map(() => STEP_MS);
  const { isPlaying, step } = useSceneLoop(gridRef, durations, 0);

  return (
    <GridFrameRow
      aria-labelledby="home-agents-heading"
      as="ul"
      columns={4}
      data-state={isPlaying ? 'play' : 'static'}
      data-testid="home-agents-grid"
      ref={gridRef}
    >
      {items.map((item, index) => {
        const isConnected = isPlaying && index === step;

        // The link's ::after covers the cell, so the whole cell is the tap
        // target while the link's name stays the client's name.
        return (
          <GridFrameCell
            as="li"
            className={cn(
              'relative flex items-center gap-4 transition-colors duration-500',
              isConnected && 'bg-gray-100',
            )}
            data-connected={isConnected ? 'true' : undefined}
            data-reveal="up"
            isInteractive
            key={item.name}
          >
            <AgentClientLogo
              className={cn(
                'transition-transform duration-500',
                isConnected && 'scale-110',
              )}
              client={item}
            />
            <div className="flex min-w-0 flex-col gap-1">
              <Link
                className="text-sm font-semibold text-foreground after:absolute after:inset-0"
                href={item.href}
              >
                {item.name}
              </Link>
              <Text color="muted" size="sm">
                {item.description}
              </Text>
            </div>
            <span
              aria-hidden="true"
              className={cn(
                'absolute right-4 top-1/2 -translate-y-1/2 transition-opacity duration-500',
                isConnected ? 'opacity-100' : 'opacity-0',
              )}
            >
              <Badge casing="normal" variant="success">
                {connected}
              </Badge>
            </span>
          </GridFrameCell>
        );
      })}
    </GridFrameRow>
  );
}
