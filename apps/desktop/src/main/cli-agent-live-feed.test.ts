import { describe, expect, it } from 'bun:test';
import type { DesktopCliAgentEvent } from '@genfeedai/contracts/desktop';
import type {
  IAgentLocalTurnLiveBatch,
  IAgentLocalTurnState,
} from '@genfeedai/contracts/interfaces/ai/agent-external-turn.interface';
import { CliAgentLiveFeed } from './cli-agent-live-feed';
import { DesktopCloudResponseError } from './cloud.service';

const HELD = { isHeld: true, isStopRequested: false };
const KEY = 'gf_live_1234567890abcdef';
const start = { runtimeKey: 'local/claude-cli', userMessage: 'Go' } as const;
const text = (value: string): DesktopCliAgentEvent => ({
  text: value,
  type: 'text-delta',
});

function createFeed(
  answer: (batch: IAgentLocalTurnLiveBatch) => Promise<IAgentLocalTurnState>,
) {
  const sent: IAgentLocalTurnLiveBatch[] = [];
  const states: IAgentLocalTurnState[] = [];
  const feed = new CliAgentLiveFeed({
    cleanToolText: (value) => value.replaceAll('/Users/ada', '~'),
    client: {
      sendLocalTurnBatch: async (_threadId, _turnId, batch) => {
        sent.push(structuredClone(batch));
        return answer(batch);
      },
    },
    fence: 3,
    intervalMs: 1,
    onState: (state) => states.push(state),
    redactSecrets: (value) =>
      value.replace(/\bgf_[A-Za-z0-9_]+/g, '[redacted]'),
    threadId: 'thread-1',
    turnId: 'turn-1',
  });
  return { feed, sent, states };
}

const until = async (isDone: () => boolean) => {
  const startedAt = Date.now();
  while (!isDone()) {
    if (Date.now() - startedAt > 2_000) throw new Error('Timed out.');
    await new Promise((resolve) => setImmediate(resolve));
  }
};
const written = (sent: IAgentLocalTurnLiveBatch[]) =>
  sent
    .flatMap(({ events }) => events)
    .map((event) => (event.type === 'text' ? event.text : ''))
    .join('');

describe('CliAgentLiveFeed', () => {
  it('never sends part of a key that arrives in pieces', async () => {
    const { feed, sent } = createFeed(async () => HELD);
    feed.open(start);
    feed.push(text(`The key is ${KEY.slice(0, 9)}`));
    await until(() => written(sent) === 'The key is ');
    feed.push(text(`${KEY.slice(9)} here.\n`));
    await until(() => written(sent).includes('here'));
    await feed.close();

    expect(written(sent)).toBe('The key is [redacted] here.\n');
  });

  it('keeps text and tool calls in order', async () => {
    const { feed, sent } = createFeed(async () => HELD);
    feed.push(text('Looking'));
    feed.push({
      toolCall: {
        argsSummary: '/Users/ada/a.ts',
        id: '1',
        name: 'get_context',
        status: 'running',
      },
      type: 'tool-call-started',
    } as DesktopCliAgentEvent);
    feed.push({
      toolCall: {
        id: '1',
        name: 'get_context',
        resultSummary: 'read /Users/ada/a.ts',
        status: 'completed',
      },
      type: 'tool-call-finished',
    } as DesktopCliAgentEvent);
    feed.push(text('Found it.\n'));
    feed.open(start);
    await until(() => sent.length === 1);
    await feed.close();

    expect(sent[0]?.events).toEqual([
      { text: 'Looking', type: 'text' },
      {
        argsSummary: '~/a.ts',
        id: '1',
        name: 'get_context',
        type: 'tool-started',
      },
      {
        id: '1',
        name: 'get_context',
        resultSummary: 'read ~/a.ts',
        status: 'completed',
        type: 'tool-finished',
      },
      { text: 'Found it.\n', type: 'text' },
    ]);
  });

  it('sends a batch that did not get through again, unchanged', async () => {
    let tries = 0;
    const { feed, sent, states } = createFeed(async () => {
      tries += 1;
      if (tries === 1) throw new TypeError('fetch failed');
      return HELD;
    });
    feed.open(start);
    await until(() => sent.length === 1);
    feed.push(text('Later.\n'));
    await until(() => sent.length === 3);
    await feed.close();

    expect(sent[1]).toEqual(sent[0] as IAgentLocalTurnLiveBatch);
    expect(sent.map(({ sequence }) => sequence)).toEqual([1, 1, 2]);
    expect(states).toEqual([HELD, HELD]);
  });

  it('goes quiet when the server does not know live views', async () => {
    const { feed, sent } = createFeed(async () => {
      throw new DesktopCloudResponseError(404, 'Not Found');
    });
    feed.open(start);
    await until(() => sent.length === 1);
    feed.push(text('More.\n'));
    const quietFrom = Date.now();
    await until(() => Date.now() - quietFrom > 20);

    expect(sent).toHaveLength(1);
  });
});
