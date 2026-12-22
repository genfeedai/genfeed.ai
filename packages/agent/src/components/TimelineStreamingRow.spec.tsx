import { TimelineStreamingRow } from '@genfeedai/agent/components/TimelineStreamingRow';
import {
  AgentWorkEventStatus,
  AgentWorkEventType,
} from '@genfeedai/agent/models/agent-chat.model';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./ToolCallDetailPanel', () => ({
  ToolCallDetailPanel: () => <div>detail-panel</div>,
}));

const NOW = new Date('2026-03-23T12:00:00.000Z');

function startedSecondsAgo(seconds: number): string {
  return new Date(NOW.getTime() - seconds * 1_000).toISOString();
}

function buildEntry(
  overrides?: Partial<Parameters<typeof TimelineStreamingRow>[0]['entry']>,
): Parameters<typeof TimelineStreamingRow>[0]['entry'] {
  return {
    createdAt: '2026-03-23T12:00:00.000Z',
    id: 'streaming-entry',
    kind: 'streaming' as const,
    runStartedAt: startedSecondsAgo(4),
    streamState: {
      activeToolCalls: [],
      isStreaming: true,
      streamingContent: '',
      streamingReasoning: '',
    },
    workEvents: [],
    ...overrides,
  };
}

describe('TimelineStreamingRow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  it('shows productized research progress instead of raw reasoning text', () => {
    render(
      <TimelineStreamingRow
        entry={buildEntry({
          streamState: {
            activeToolCalls: [
              {
                arguments: {},
                id: 'tool-1',
                name: 'get_sources',
                startedAt: '2026-03-23T12:00:00.000Z',
                status: 'running',
              },
            ],
            isStreaming: true,
            streamingContent: '',
            streamingReasoning:
              'Searching across sources for evidence.\nThen comparing results line by line.',
          },
        })}
      />,
    );

    // T3 density: a running tool paints the turn as a work entry, so the
    // status header is suppressed and raw reasoning text never renders.
    expect(screen.getByText('Get Sources')).toBeTruthy();
    expect(screen.queryByText('get_sources')).toBeNull();
    expect(
      screen.queryByText('Then comparing results line by line.'),
    ).toBeNull();
    expect(
      screen.queryByText('Searching across sources for evidence.'),
    ).toBeNull();
  });

  it('shows waiting-for-input state from active work events', () => {
    render(
      <TimelineStreamingRow
        entry={buildEntry({
          workEvents: [
            {
              createdAt: '2026-03-23T12:00:00.000Z',
              detail: 'Choose the export format.',
              event: AgentWorkEventType.INPUT_REQUESTED,
              id: 'input-1',
              inputRequestId: 'input-1',
              label: 'Awaiting input',
              runId: 'run-1',
              status: AgentWorkEventStatus.RUNNING,
              threadId: 'thread-1',
            },
          ],
        })}
      />,
    );

    // The input request renders once as a work entry; the status header is
    // suppressed when a meaningful event already paints the turn.
    expect(screen.getByText('Input Required')).toBeTruthy();
    expect(screen.getAllByText('Choose the export format.')).toHaveLength(1);
  });

  it('displays each received answer chunk immediately without a second typing queue', () => {
    const initial = buildEntry({
      streamState: {
        activeToolCalls: [],
        isStreaming: true,
        streamingContent: 'First received chunk',
        streamingReasoning: '',
      },
    });
    const view = render(<TimelineStreamingRow entry={initial} />);
    expect(screen.getByText('First received chunk')).toBeTruthy();

    const appendedContent = `First received chunk ${'Appended answer. '.repeat(100)}tail-marker`;
    view.rerender(
      <TimelineStreamingRow
        entry={{
          ...initial,
          streamState: {
            ...initial.streamState,
            streamingContent: appendedContent,
          },
        }}
      />,
    );
    expect(screen.getByText(/tail-marker/).textContent).toContain(
      appendedContent,
    );
  });

  it('renders one status line with the timer while nothing else paints the turn', () => {
    render(<TimelineStreamingRow entry={buildEntry()} />);

    expect(screen.getByLabelText('Thinking')).toBeTruthy();
    expect(screen.getByText('4s')).toBeTruthy();
    expect(screen.queryByText(/Working for/)).toBeNull();
  });

  it('does not render tool work events twice when active tool calls exist', () => {
    render(
      <TimelineStreamingRow
        entry={buildEntry({
          streamState: {
            activeToolCalls: [
              {
                arguments: {},
                id: 'tool-1',
                name: 'check_onboarding_status',
                startedAt: '2026-03-23T12:00:00.000Z',
                status: 'running',
              },
            ],
            isStreaming: true,
            streamingContent: '',
            streamingReasoning: '',
          },
          workEvents: [
            {
              createdAt: '2026-03-23T12:00:01.000Z',
              detail: 'Running check_onboarding_status',
              event: AgentWorkEventType.TOOL_STARTED,
              id: 'work-tool-1',
              label: 'Check Onboarding',
              runId: 'run-1',
              status: AgentWorkEventStatus.RUNNING,
              threadId: 'thread-1',
              toolCallId: 'tool-1',
              toolName: 'check_onboarding_status',
            },
          ],
        })}
      />,
    );

    // The active tool call owns the entry; its mirrored work event (same
    // toolCallId) is dropped instead of rendering the turn twice.
    expect(screen.getAllByText('Check Onboarding')).toHaveLength(1);
    expect(screen.queryByText('Running check_onboarding_status')).toBeNull();
  });

  it('counts the elapsed run time up every second', () => {
    render(
      <TimelineStreamingRow
        entry={buildEntry({ runStartedAt: startedSecondsAgo(58) })}
      />,
    );
    expect(screen.getByText('58s')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(3_000);
    });

    expect(screen.getByText('1m 1s')).toBeInTheDocument();
  });

  it('keeps the running footer counting once text owns the turn', () => {
    render(
      <TimelineStreamingRow
        entry={buildEntry({
          streamState: {
            activeToolCalls: [],
            isStreaming: true,
            streamingContent: 'Partial answer',
            streamingReasoning: '',
          },
        })}
      />,
    );
    expect(screen.getByText('Working for 4s')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1_000);
    });

    expect(screen.getByText('Working for 5s')).toBeInTheDocument();
  });

  it('drops the live timer when the turn is stalled', () => {
    const runStartedAt = startedSecondsAgo(85);
    const { rerender } = render(
      <TimelineStreamingRow entry={buildEntry({ runStartedAt })} />,
    );
    expect(screen.getByText('1m 25s')).toBeInTheDocument();

    rerender(
      <TimelineStreamingRow
        entry={buildEntry({ isStalled: true, runStartedAt })}
      />,
    );
    expect(screen.queryByText('1m 25s')).not.toBeInTheDocument();
  });
});
