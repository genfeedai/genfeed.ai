import type { HeroAgent } from '@data/hero-agents';
import AgentLogoMark from '@web-components/content/AgentLogoMark';

/** How long each agent holds the headline. The CSS cycle is eight of these. */
const TURN_SECONDS = 2.4;
/** Starts the first name already on screen instead of fading in from nothing. */
const FIRST_NAME_HEAD_START_SECONDS = 0.5;

/**
 * The headline with the agent taking turns at its last words.
 *
 * Every name sits in the same grid cell, so the cell is as wide as the longest
 * name and the line never jumps. The turns are a CSS animation, so the
 * headline needs no script and the first name is in the server's HTML.
 * Assistive technology and crawlers get the whole sentence once, in `title`;
 * the moving part is hidden from them, so a screen reader does not announce a
 * new headline every few seconds.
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
  return (
    <>
      <span className="sr-only">{title}</span>
      <span aria-hidden="true">
        {lead}{' '}
        <span className="inline-grid align-baseline">
          {agents.map((agent, index) => (
            <span
              className="animate-gen-agent-turn col-start-1 row-start-1 inline-flex items-center justify-center gap-[0.22em]"
              key={agent.name}
              style={{
                animationDelay: `${index * TURN_SECONDS - FIRST_NAME_HEAD_START_SECONDS}s`,
                animationDuration: `${agents.length * TURN_SECONDS}s`,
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
