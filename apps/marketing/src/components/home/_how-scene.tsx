'use client';

import {
  AGENT_CLIENT_FAMILIES,
  getAgentClient,
} from '@data/agent-clients.data';
import { cn } from '@genfeedai/helpers';
import { Badge } from '@ui/primitives/badge';
import { SchematicConnector, SchematicNode } from '@ui/primitives/schematic';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import AgentClientLogo from '@web-components/content/AgentClientLogo';
import type { HomeCopy } from '@website-src/i18n/copy/home-types';
import { useSceneLoop } from './_scene-loop';

const CONNECT_FAMILIES = AGENT_CLIENT_FAMILIES.slice(0, 4);

const REVIEW_VARIANTS = ['outline', 'outline', 'info', 'success'] as const;

/**
 * The three steps played in order: the agent connects, the brief goes in and
 * the answer comes back, then the work waits for review and moves on to
 * scheduled and published. Only the statuses move: every card keeps its
 * content from the first paint to the last.
 */
const PHASES = ['start', 'connect', 'ask', 'answer', 'review', 'done'] as const;
type Phase = (typeof PHASES)[number];
const DURATIONS = [900, 1500, 1400, 1700, 1500, 0] as const;
const RESTING_STEP = PHASES.indexOf('done');

const reached = (phase: Phase, target: Phase): boolean =>
  PHASES.indexOf(phase) >= PHASES.indexOf(target);

/** Which of the three cards the scene is on. */
function activeCard(phase: Phase): number {
  if (phase === 'start' || phase === 'connect') return 0;
  if (phase === 'ask' || phase === 'answer') return 1;
  return 2;
}

/** A flat mock row: a 1px rule above, label left, state right. */
const MOCK_ROW_CLASS =
  'flex items-center justify-between gap-3 border-t border-border py-2.5';

function ConnectMock({
  copy,
  phase,
}: {
  copy: HomeCopy['how']['connectMock'];
  phase: Phase;
}): React.ReactElement {
  const isConnected = reached(phase, 'connect');
  return (
    <div className="flex flex-col">
      {CONNECT_FAMILIES.map((family, index) => (
        <div
          className={cn(
            MOCK_ROW_CLASS,
            'transition-colors duration-300',
            index === 0 && phase === 'connect' && 'bg-gray-100',
          )}
          key={family.name}
        >
          <span className="flex items-center gap-3">
            <AgentClientLogo
              className="size-5"
              client={getAgentClient(family.slugs[0])}
            />
            <Text size="sm">{family.name}</Text>
          </span>
          <Badge
            casing="normal"
            variant={index === 0 && isConnected ? 'success' : 'outline'}
          >
            {index === 0 && isConnected ? copy.connected : copy.connect}
          </Badge>
        </div>
      ))}
    </div>
  );
}

function AskMock({
  copy,
  phase,
}: {
  copy: HomeCopy['how']['askMock'];
  phase: Phase;
}): React.ReactElement {
  const isAnswered = reached(phase, 'answer');
  return (
    <div className="flex flex-col gap-4">
      <div
        className={cn(
          'border-y border-border py-2.5 transition-colors duration-300',
          phase === 'ask' && 'bg-gray-100',
        )}
      >
        <Text size="sm">{copy.prompt}</Text>
      </div>
      <Text color="muted" size="sm">
        {copy.answer}
      </Text>
      <span className="flex flex-wrap gap-1.5">
        {copy.badges.map((badge) => (
          <Badge
            casing="normal"
            key={badge}
            variant={isAnswered ? 'success' : 'outline'}
          >
            {badge}
          </Badge>
        ))}
      </span>
    </div>
  );
}

function ReviewMock({
  phase,
  rows,
}: {
  phase: Phase;
  rows: HomeCopy['how']['reviewRows'];
}): React.ReactElement {
  const isDone = reached(phase, 'done');
  return (
    <div className="flex flex-col">
      {rows.map((row, index) => (
        <div
          className={cn(
            MOCK_ROW_CLASS,
            'transition-colors duration-300',
            phase === 'review' && 'bg-gray-100',
          )}
          key={row.label}
        >
          <Text size="sm">{row.label}</Text>
          {/* Everything waits as a draft to review, then moves on. */}
          <Badge
            casing="normal"
            variant={isDone ? REVIEW_VARIANTS[index] : 'outline'}
          >
            {isDone ? row.state : rows[0]?.state}
          </Badge>
        </div>
      ))}
    </div>
  );
}

interface HomeHowSceneProps {
  copy: HomeCopy['how'];
}

/**
 * The three steps as one scene that plays once, the first time it is on
 * screen, and stays finished. The cards are never empty and never step back.
 */
export default function HomeHowScene({
  copy,
}: HomeHowSceneProps): React.ReactElement {
  const { isPlaying, sceneRef, step } = useSceneLoop(
    DURATIONS,
    RESTING_STEP,
    'once',
  );
  const phase = PHASES[step] ?? 'done';
  const card = activeCard(phase);
  const stepMocks: readonly React.ReactElement[] = [
    <ConnectMock copy={copy.connectMock} key="connect" phase={phase} />,
    <AskMock copy={copy.askMock} key="ask" phase={phase} />,
    <ReviewMock key="review" phase={phase} rows={copy.reviewRows} />,
  ];
  const lastIndex = copy.steps.length - 1;

  return (
    <ol
      aria-labelledby="home-workflow-heading"
      className="grid grid-cols-1 gap-10 lg:grid-cols-3"
      data-phase={phase}
      data-state={isPlaying ? 'play' : 'static'}
      data-testid="home-how-scene"
      ref={sceneRef}
    >
      {copy.steps.map((item, index) => (
        <li className="relative" key={item.title}>
          <SchematicNode
            className="flex h-full flex-col gap-5 p-6 transition-shadow duration-300"
            isActive={isPlaying && index === card}
          >
            <div className="flex items-center gap-3">
              <Badge shape="pill" variant="inverse">
                {index + 1}
              </Badge>
              <Heading as="h3" size="xl">
                {item.title}
              </Heading>
            </div>
            <div aria-hidden="true" className="min-h-44">
              {stepMocks[index]}
            </div>
            <Text as="p" color="muted" size="sm">
              {item.description}
            </Text>
          </SchematicNode>
          {/* The wire to the next step lights once the work has moved on:
              across on desktop, down on mobile. */}
          {index < lastIndex ? (
            <>
              <SchematicConnector
                className="absolute left-full top-1/2 hidden w-10 min-w-0 -translate-y-1/2 lg:block"
                isActive={card > index}
              />
              <SchematicConnector
                className="absolute left-1/2 top-full h-10 min-h-0 -translate-x-1/2 lg:hidden"
                isActive={card > index}
                orientation="vertical"
              />
            </>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
