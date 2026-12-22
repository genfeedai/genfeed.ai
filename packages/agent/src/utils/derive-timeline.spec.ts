import type {
  AgentChatMessage,
  AgentWorkEvent,
} from '@genfeedai/agent/models/agent-chat.model';
import {
  AgentWorkEventStatus,
  AgentWorkEventType,
} from '@genfeedai/agent/models/agent-chat.model';
import { describe, expect, it } from 'vitest';
import type { EnrichedWorkEvent, TimelineStreaming } from './derive-timeline';
import {
  collapseSupersededSnapshotCards,
  deriveTimeline,
} from './derive-timeline';

const idleStream: TimelineStreaming['streamState'] = {
  activeToolCalls: [],
  isStreaming: false,
  streamingContent: '',
  streamingReasoning: '',
};

function msg(
  role: 'user' | 'assistant',
  id: string,
  createdAt: string,
  metadata?: Record<string, unknown>,
) {
  return {
    content: `${role} ${id}`,
    createdAt,
    id,
    metadata,
    role,
    threadId: 't1',
  } as AgentChatMessage;
}

function workEvent(
  overrides: Partial<EnrichedWorkEvent> & { id: string; createdAt: string },
): EnrichedWorkEvent {
  return {
    event: AgentWorkEventType.TOOL_COMPLETED,
    label: 'Tool',
    status: AgentWorkEventStatus.COMPLETED,
    threadId: 't1',
    ...overrides,
  };
}

describe('deriveTimeline', () => {
  it('returns empty array for empty state', () => {
    const result = deriveTimeline([], [], idleStream, null);
    expect(result).toEqual([]);
  });

  it('returns user + assistant entries sorted by createdAt', () => {
    const messages = [
      msg('assistant', 'a1', '2026-01-01T00:00:02Z'),
      msg('user', 'u1', '2026-01-01T00:00:01Z'),
      msg('user', 'u2', '2026-01-01T00:00:03Z'),
    ];

    const result = deriveTimeline(messages, [], idleStream, null);

    expect(result).toHaveLength(3);
    expect(result[0].kind).toBe('user-message');
    expect(result[0].id).toBe('msg-u1');
    expect(result[1].kind).toBe('assistant-message');
    expect(result[1].id).toBe('msg-a1');
    expect(result[2].kind).toBe('user-message');
    expect(result[2].id).toBe('msg-u2');
  });

  it('places finished work after the assistant answer (duration at end of turn)', () => {
    const messages = [
      msg('user', 'u1', '2026-01-01T00:00:01Z'),
      msg('assistant', 'a1', '2026-01-01T00:00:05Z'),
    ];
    const events = [
      workEvent({
        createdAt: '2026-01-01T00:00:03Z',
        id: 'w1',
        runId: 'r1',
        toolName: 'search',
      }),
    ];

    const result = deriveTimeline(messages, events, idleStream, null);

    expect(result).toHaveLength(3);
    expect(result[0].kind).toBe('user-message');
    expect(result[1].kind).toBe('assistant-message');
    expect(result[2].kind).toBe('work-group');
  });

  it('places settled work-group after the assistant answer for the same turn', () => {
    const ts = '2026-01-01T00:00:02Z';
    const messages = [
      msg('user', 'u1', '2026-01-01T00:00:01Z'),
      msg('assistant', 'a1', ts),
    ];
    const events = [
      workEvent({ createdAt: ts, id: 'w1', runId: 'r1', toolName: 'search' }),
    ];

    const result = deriveTimeline(messages, events, idleStream, null);

    expect(result).toHaveLength(3);
    expect(result[0].kind).toBe('user-message');
    expect(result[1].kind).toBe('assistant-message');
    expect(result[2].kind).toBe('work-group');
  });

  it('enriches work events with metadata.toolCalls data', () => {
    const messages = [
      msg('user', 'u1', '2026-01-01T00:00:01Z'),
      msg('assistant', 'a1', '2026-01-01T00:00:05Z', {
        toolCalls: [
          {
            arguments: {},
            durationMs: 1234,
            id: 'tc1',
            name: 'search',
            resultSummary: 'Found 5 results',
            status: 'completed',
          },
        ],
      }),
    ];
    const events = [
      workEvent({
        createdAt: '2026-01-01T00:00:03Z',
        id: 'w1',
        runId: 'r1',
        toolName: 'search',
      }),
    ];

    const result = deriveTimeline(messages, events, idleStream, null);

    const workGroup = result.find((e) => e.kind === 'work-group');
    expect(workGroup).toBeDefined();
    if (workGroup?.kind === 'work-group') {
      const enriched = workGroup.events[0];
      expect(enriched.durationMs).toBe(1234);
      expect(enriched.resultSummary).toBe('Found 5 results');
    }
  });

  it('appends streaming entry when stream is active', () => {
    const activeStream: TimelineStreaming['streamState'] = {
      activeToolCalls: [],
      isStreaming: true,
      streamingContent: 'Thinking...',
      streamingReasoning: '',
    };

    const result = deriveTimeline(
      [],
      [],
      activeStream,
      '2026-03-23T12:00:00.000Z',
    );

    expect(result).toHaveLength(1);
    expect(result[0].kind).toBe('streaming');
    if (result[0].kind === 'streaming') {
      expect(result[0].streamState.streamingContent).toBe('Thinking...');
      expect(result[0].runStartedAt).toBe('2026-03-23T12:00:00.000Z');
    }
  });

  it('includes input request events in work groups', () => {
    const messages = [msg('user', 'u1', '2026-01-01T00:00:01Z')];
    const events = [
      workEvent({
        createdAt: '2026-01-01T00:00:02Z',
        event: AgentWorkEventType.INPUT_REQUESTED,
        id: 'w1',
        inputRequestId: 'ir1',
        label: 'Needs approval',
        runId: 'r1',
      }),
    ];

    const result = deriveTimeline(messages, events, idleStream, null);

    expect(result).toHaveLength(2);
    const workGroup = result.find((e) => e.kind === 'work-group');
    expect(workGroup).toBeDefined();
    if (workGroup?.kind === 'work-group') {
      expect(workGroup.events[0].event).toBe(
        AgentWorkEventType.INPUT_REQUESTED,
      );
      expect(workGroup.events[0].inputRequestId).toBe('ir1');
    }
  });

  it('does not duplicate between historical and streaming entries', () => {
    const activeStream: TimelineStreaming['streamState'] = {
      activeToolCalls: [],
      isStreaming: true,
      streamingContent: '',
      streamingReasoning: '',
    };

    const messages = [msg('user', 'u1', '2026-01-01T00:00:01Z')];
    const events = [
      workEvent({
        createdAt: '2026-01-01T00:00:02Z',
        id: 'w-done',
        runId: 'r1',
        status: AgentWorkEventStatus.COMPLETED,
        toolName: 'search',
      }),
      workEvent({
        createdAt: '2026-01-01T00:00:03Z',
        id: 'w-running',
        runId: 'r1',
        status: AgentWorkEventStatus.RUNNING,
        toolName: 'generate',
      }),
    ];

    const result = deriveTimeline(
      messages,
      events,
      activeStream,
      '2026-03-23T12:00:00.000Z',
    );

    // Completed event goes to work-group, running event goes to streaming
    const workGroups = result.filter((e) => e.kind === 'work-group');
    const streamingEntries = result.filter((e) => e.kind === 'streaming');

    expect(workGroups).toHaveLength(1);
    expect(streamingEntries).toHaveLength(1);

    if (workGroups[0].kind === 'work-group') {
      expect(workGroups[0].events).toHaveLength(1);
      expect(workGroups[0].events[0].id).toBe('w-done');
    }

    if (streamingEntries[0].kind === 'streaming') {
      expect(streamingEntries[0].workEvents).toHaveLength(1);
      expect(streamingEntries[0].workEvents[0].id).toBe('w-running');
    }
  });

  it('filters generic run lifecycle rows when specific step events exist', () => {
    const events = [
      workEvent({
        createdAt: '2026-01-01T00:00:02Z',
        event: AgentWorkEventType.STARTED,
        id: 'w-start',
        label: 'Run started',
        runId: 'r1',
        status: AgentWorkEventStatus.RUNNING,
      }),
      workEvent({
        createdAt: '2026-01-01T00:00:03Z',
        id: 'w-tool',
        label: 'Check Onboarding',
        runId: 'r1',
        status: AgentWorkEventStatus.COMPLETED,
        toolName: 'check_onboarding_status',
      }),
      workEvent({
        createdAt: '2026-01-01T00:00:04Z',
        event: AgentWorkEventType.COMPLETED,
        id: 'w-complete',
        label: 'Run completed',
        runId: 'r1',
        status: AgentWorkEventStatus.COMPLETED,
      }),
    ];

    const result = deriveTimeline([], events, idleStream, null);
    const workGroup = result.find((entry) => entry.kind === 'work-group');

    expect(workGroup).toBeDefined();
    if (workGroup?.kind === 'work-group') {
      expect(workGroup.events).toHaveLength(1);
      expect(workGroup.events[0].id).toBe('w-tool');
      expect(workGroup.presentation).toBe('live');
    }
  });

  it('collapses repeated tool lifecycle events into one visible step', () => {
    const events = [
      workEvent({
        createdAt: '2026-01-01T00:00:02Z',
        detail: 'Starting check_onboarding_status',
        event: AgentWorkEventType.TOOL_STARTED,
        id: 'w-tool-start',
        label: 'Check Onboarding',
        runId: 'r1',
        status: AgentWorkEventStatus.RUNNING,
        toolCallId: 'tc-1',
        toolName: 'check_onboarding_status',
      }),
      workEvent({
        createdAt: '2026-01-01T00:00:03Z',
        detail: 'Schema has not been registered for model "User".',
        event: AgentWorkEventType.TOOL_COMPLETED,
        id: 'w-tool-complete',
        label: 'Check Onboarding',
        runId: 'r1',
        status: AgentWorkEventStatus.FAILED,
        toolCallId: 'tc-1',
        toolName: 'check_onboarding_status',
      }),
    ];

    const result = deriveTimeline([], events, idleStream, null);
    const workGroup = result.find((entry) => entry.kind === 'work-group');

    expect(workGroup).toBeDefined();
    if (workGroup?.kind === 'work-group') {
      expect(workGroup.events).toHaveLength(1);
      expect(workGroup.events[0].id).toBe('w-tool-start');
      expect(workGroup.events[0].status).toBe(AgentWorkEventStatus.FAILED);
      expect(workGroup.events[0].event).toBe(AgentWorkEventType.TOOL_COMPLETED);
      expect(workGroup.events[0].detail).toBe(
        'Schema has not been registered for model "User".',
      );
      expect(workGroup.presentation).toBe('live');
    }
  });

  it('archives completed work groups when a following assistant message exists', () => {
    const messages = [
      msg('user', 'u1', '2026-01-01T00:00:01Z'),
      msg('assistant', 'a1', '2026-01-01T00:00:05Z'),
    ];
    const events = [
      workEvent({
        createdAt: '2026-01-01T00:00:03Z',
        durationMs: 1800,
        id: 'w1',
        runId: 'r1',
        startedAt: '2026-01-01T00:00:02Z',
        status: AgentWorkEventStatus.COMPLETED,
        toolName: 'search',
      }),
    ];

    const result = deriveTimeline(messages, events, idleStream, null);
    const workGroup = result.find((entry) => entry.kind === 'work-group');

    expect(workGroup).toBeDefined();
    if (workGroup?.kind === 'work-group') {
      expect(workGroup.presentation).toBe('archived');
      // Wall clock: started 00:00:02 → answer 00:00:05 = 3000ms (includes
      // model synthesis). Also at least tool duration 1800ms.
      expect(workGroup.totalDurationMs).toBe(3000);
    }
  });

  it('drops lifecycle-only bookends so they never become Worked for rows', () => {
    const messages = [
      msg('user', 'u1', '2026-01-01T00:00:01Z'),
      msg('assistant', 'a1', '2026-01-01T00:00:10Z'),
    ];
    const events = [
      workEvent({
        createdAt: '2026-01-01T00:00:02Z',
        event: AgentWorkEventType.STARTED,
        id: 'life-start',
        label: 'Agent started',
        runId: 'r1',
        status: AgentWorkEventStatus.COMPLETED,
      }),
      workEvent({
        createdAt: '2026-01-01T00:00:03Z',
        durationMs: 4000,
        id: 'tool-1',
        runId: 'r1',
        startedAt: '2026-01-01T00:00:03Z',
        status: AgentWorkEventStatus.COMPLETED,
        toolName: 'search',
      }),
      workEvent({
        createdAt: '2026-01-01T00:00:08Z',
        event: AgentWorkEventType.COMPLETED,
        id: 'life-end',
        label: 'Run completed',
        runId: 'r1',
        status: AgentWorkEventStatus.COMPLETED,
      }),
      workEvent({
        createdAt: '2026-01-01T00:00:09Z',
        event: AgentWorkEventType.COMPLETED,
        id: 'life-other',
        label: 'Agent completed',
        runId: 'r2',
        status: AgentWorkEventStatus.COMPLETED,
      }),
    ];

    const result = deriveTimeline(messages, events, idleStream, null);
    const workGroups = result.filter((entry) => entry.kind === 'work-group');

    expect(workGroups).toHaveLength(1);
    if (workGroups[0]?.kind === 'work-group') {
      expect(workGroups[0].events.every((event) => event.toolName)).toBe(true);
      expect(workGroups[0].events).toHaveLength(1);
    }
  });

  it('merges split runIds into one Worked for summary after the answer', () => {
    const messages = [
      msg('user', 'u1', '2026-01-01T00:00:00Z'),
      msg('assistant', 'a1', '2026-01-01T00:00:20Z'),
    ];
    const events = [
      workEvent({
        createdAt: '2026-01-01T00:00:02Z',
        durationMs: 2000,
        id: 'w-a',
        runId: 'run-a',
        startedAt: '2026-01-01T00:00:01Z',
        status: AgentWorkEventStatus.COMPLETED,
        toolName: 'search',
      }),
      workEvent({
        createdAt: '2026-01-01T00:00:08Z',
        durationMs: 3000,
        id: 'w-b',
        runId: 'run-b',
        startedAt: '2026-01-01T00:00:05Z',
        status: AgentWorkEventStatus.COMPLETED,
        toolName: 'generate',
      }),
    ];

    const result = deriveTimeline(messages, events, idleStream, null);
    const workGroups = result.filter((entry) => entry.kind === 'work-group');

    expect(workGroups).toHaveLength(1);
    if (workGroups[0]?.kind === 'work-group') {
      expect(workGroups[0].events).toHaveLength(2);
      expect(workGroups[0].presentation).toBe('archived');
    }
  });

  it('does not under-report multi-step runs as a single short tool durationMs', () => {
    const messages = [
      msg('user', 'u1', '2026-01-01T00:00:00Z'),
      msg('assistant', 'a1', '2026-01-01T00:00:45Z'),
    ];
    const events = [
      workEvent({
        createdAt: '2026-01-01T00:00:01Z',
        durationMs: 483,
        id: 'w-fast',
        runId: 'r1',
        startedAt: '2026-01-01T00:00:01Z',
        status: AgentWorkEventStatus.COMPLETED,
        toolName: 'search',
      }),
      workEvent({
        createdAt: '2026-01-01T00:00:20Z',
        durationMs: 5000,
        id: 'w-slow',
        runId: 'r1',
        startedAt: '2026-01-01T00:00:15Z',
        status: AgentWorkEventStatus.COMPLETED,
        toolName: 'generate',
      }),
    ];

    const result = deriveTimeline(messages, events, idleStream, null);
    const workGroup = result.find((entry) => entry.kind === 'work-group');

    expect(workGroup).toBeDefined();
    if (workGroup?.kind === 'work-group') {
      // First tool start 00:00:01 → answer 00:00:45 = 44000ms, not 483ms.
      expect(workGroup.totalDurationMs).toBe(44000);
      expect(workGroup.totalDurationMs).toBeGreaterThan(483);
    }
  });

  it('keeps completed work groups live when no assistant message follows', () => {
    const events = [
      workEvent({
        createdAt: '2026-01-01T00:00:03Z',
        id: 'w1',
        runId: 'r1',
        status: AgentWorkEventStatus.COMPLETED,
        toolName: 'search',
      }),
    ];

    const result = deriveTimeline([], events, idleStream, null);
    const workGroup = result.find((entry) => entry.kind === 'work-group');

    expect(workGroup).toBeDefined();
    if (workGroup?.kind === 'work-group') {
      expect(workGroup.presentation).toBe('live');
    }
  });

  it('merges 7d and 30d analytics into one card with period snapshots', () => {
    const messages = [
      msg('assistant', 'a1', '2026-01-01T00:00:01Z', {
        uiActions: [
          {
            data: { period: '7d' },
            id: 'analytics-snapshot:org:7d',
            metrics: { items: [{ label: 'Views', value: 1 }] },
            title: 'Analytics summary (7d)',
            type: 'analytics_snapshot_card',
          },
        ],
      }),
      msg('assistant', 'a2', '2026-01-01T00:00:02Z', {
        uiActions: [
          {
            data: { period: '30d' },
            id: 'analytics-snapshot:org:30d',
            metrics: { items: [{ label: 'Views', value: 2 }] },
            title: 'Analytics summary (30d)',
            type: 'analytics_snapshot_card',
          },
        ],
      }),
    ];

    const collapsed = collapseSupersededSnapshotCards(messages);
    const cards = collapsed.flatMap(
      (message) => message.metadata?.uiActions ?? [],
    );
    expect(cards).toHaveLength(1);
    expect(cards[0]?.type).toBe('analytics_snapshot_card');
    expect(cards[0]?.title).toBe('Analytics summary');
    const periods = cards[0]?.data?.periodSnapshots as
      | Array<{ period: string }>
      | undefined;
    expect(periods?.map((entry) => entry.period).toSorted()).toEqual([
      '30d',
      '7d',
    ]);
    expect(collapsed[0]?.metadata?.uiActions ?? []).toHaveLength(0);
    expect(collapsed[1]?.metadata?.uiActions).toHaveLength(1);

    const timeline = deriveTimeline(messages, [], idleStream, null);
    const assistantCards = timeline
      .filter((entry) => entry.kind === 'assistant-message')
      .flatMap((entry) =>
        entry.kind === 'assistant-message'
          ? (entry.message.metadata?.uiActions ?? [])
          : [],
      );
    expect(assistantCards).toHaveLength(1);
  });
});
