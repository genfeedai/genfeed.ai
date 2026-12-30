import { act, fireEvent, render, screen } from '@testing-library/react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Alert } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Agent from '@/app/(protected)/(tabs)/agent';
import { useMobileAuth } from '@/contexts/auth-context';
import { useWorkspace } from '@/contexts/workspace-context';
import { apiRequest } from '@/services/api/base-http.service';

vi.mock('@/services/api/base-http.service', () => ({ apiRequest: vi.fn() }));
vi.mock('@/services/api/request-scope', () => ({
  clearRequestScope: vi.fn(),
  loadRequestScope: async () => ({ brandId: 'brand' }),
}));

vi.mock('@/contexts/workspace-context', () => ({
  useWorkspace: vi.fn(() => ({
    refresh: async () => undefined,
    visit: 0,
  })),
}));

const getToken = async () => 'token';

interface Turn {
  body: { brandId?: string; clientRequestId: string; content: string };
  endpoint: string;
}

/** The thread as the API keeps it. A turn is only queued, never answered. */
const api = {
  failures: new Map<string, string>(),
  messages: [] as { attributes: object; id: string }[],
  snapshot: {} as object,
  threads: [] as object[],
  turns: [] as Turn[],
};

function finish(runId: string, content: string | null, snapshot = {}) {
  if (content) {
    api.messages.push({
      attributes: { content, metadata: { runId }, role: 'assistant' },
      id: `reply-${runId}`,
    });
  }
  api.snapshot = { activeRun: { runId, status: 'completed' }, ...snapshot };
}

async function answer(_token: string, endpoint: string, options?: object) {
  const name = endpoint.split('/').at(-1) ?? '';
  const failure = api.failures.get(name);
  if (failure) throw new Error(failure);
  if (name === 'messages') return { data: [...api.messages] };
  if (name === 'snapshot') return api.snapshot;
  if (name === 'threads') return { data: api.threads };
  if (name === 'turns') {
    const { body } = options as Turn;
    api.turns.push({ body, endpoint });
    const runId = `run-${api.turns.length}`;
    api.messages.push({
      attributes: { content: body.content, role: 'user' },
      id: `sent-${api.turns.length}`,
    });
    api.snapshot = { activeRun: { runId, status: 'queued' } };
    return { executionId: runId, status: 'queued', threadId: 'thread' };
  }
  throw new Error(`Unexpected ${endpoint}`);
}

const nextPoll = () => act(() => vi.advanceTimersByTimeAsync(1_500));

function allowSharing() {
  vi.mocked(Alert.alert)
    .mock.calls.at(-1)?.[2]
    ?.find((button) => button.text === 'Allow')
    ?.onPress?.();
}

async function say(content: string) {
  fireEvent.change(screen.getByLabelText('Message Agent'), {
    target: { value: content },
  });
  const asked = vi.mocked(Alert.alert).mock.calls.length;
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    if (vi.mocked(Alert.alert).mock.calls.length > asked) allowSharing();
  });
}

function openThread() {
  vi.mocked(useLocalSearchParams).mockReturnValue({
    thread: 'thread',
    title: 'Padel club',
  });
  api.messages = [
    { attributes: { content: 'Plan my week', role: 'user' }, id: '1' },
    { attributes: { content: 'internal', role: 'tool' }, id: '2' },
    { attributes: { content: 'Here it is.', role: 'assistant' }, id: '3' },
  ];
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.failures.clear();
  api.messages = [];
  api.snapshot = {};
  api.threads = [];
  api.turns = [];
  vi.mocked(Alert.alert).mockClear();
  vi.mocked(apiRequest).mockReset();
  vi.mocked(apiRequest).mockImplementation(answer as typeof apiRequest);
  vi.mocked(useLocalSearchParams).mockReturnValue({});
  vi.mocked(useWorkspace).mockReturnValue({ ...useWorkspace(), visit: 0 });
  vi.mocked(useMobileAuth).mockReturnValue({ ...useMobileAuth(), getToken });
});

afterEach(() => {
  vi.useRealTimers();
});

it('waits for the reply the server writes after it queued the message', async () => {
  render(<Agent />);
  await screen.findByText('YouTube thumbnail');
  await say('Plan my week');
  expect(api.turns[0]).toMatchObject({
    body: { brandId: 'brand', content: 'Plan my week' },
    endpoint: 'agent/threads/turns',
  });
  expect(screen.queryByText('No reply received.')).toBeNull();
  expect(screen.getByText('Thinking…')).toBeTruthy();
  await nextPoll();
  expect(screen.getAllByText('Plan my week')).toHaveLength(1);
  expect(screen.getByText('Thinking…')).toBeTruthy();

  finish('run-1', 'Here is a plan.');
  await nextPoll();
  expect(screen.getByText('Here is a plan.')).toBeTruthy();
  expect(screen.queryByText('Thinking…')).toBeNull();

  await say('Add Friday');
  expect(api.turns[1]?.endpoint).toBe('agent/threads/thread/turns');
  expect(api.turns[1]?.body).not.toHaveProperty('brandId');
});

it('restores a message that was not sent, and retries it under the same id', async () => {
  render(<Agent />);
  api.failures.set('turns', 'Offline');
  await say('Plan my week');
  expect(await screen.findByText('Offline')).toBeTruthy();
  expect(screen.getByDisplayValue('Plan my week')).toBeTruthy();
  const ids = () =>
    vi
      .mocked(apiRequest)
      .mock.calls.filter(([, endpoint]) => endpoint.endsWith('turns'))
      .map(
        ([, , options]) => (options as unknown as Turn).body.clientRequestId,
      );
  api.failures.clear();
  await say('Plan my week');
  expect(ids()).toHaveLength(2);
  expect(ids()[0]).toBe(ids()[1]);
});

it('never offers to send again a message the server already has', async () => {
  render(<Agent />);
  await say('Plan my week');
  api.failures.set('snapshot', 'Offline');
  for (let poll = 0; poll < 5; poll += 1) await nextPoll();
  expect(screen.getByText(/^Your message was sent/)).toBeTruthy();
  expect(screen.getByText('Plan my week')).toBeTruthy();
  expect(screen.queryByDisplayValue('Plan my week')).toBeNull();
});

it('says why a run failed', async () => {
  render(<Agent />);
  await say('Plan my week');
  api.snapshot = {
    activeRun: { runId: 'run-1', status: 'failed' },
    timeline: [
      { detail: 'An older failure', kind: 'error', runId: 'run-0' },
      { detail: 'Not enough credits.', kind: 'error', runId: 'run-1' },
    ],
  };
  await nextPoll();
  expect(screen.getByText('Not enough credits.')).toBeTruthy();
  expect(screen.queryByText('Thinking…')).toBeNull();
});

it('shows a question from the agent and answers it with a tap', async () => {
  render(<Agent />);
  await say('Make a reel');
  finish('run-1', null, {
    pendingInputRequests: [
      {
        options: [{ label: 'The court' }, { label: 'The players' }],
        prompt: 'What should it open on?',
        runId: 'run-1',
      },
    ],
  });
  await nextPoll();
  expect(screen.getByText('What should it open on?')).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'The players' }));
  });
  expect(api.turns[1]?.body.content).toBe('The players');
  expect(screen.queryByText('What should it open on?')).toBeNull();
});

it('points to the web when the reply has no text the app can show', async () => {
  render(<Agent />);
  await say('Make a reel');
  finish('run-1', null);
  await nextPoll();
  expect(screen.getByText(/Open the thread on the web/)).toBeTruthy();
});

it('picks up a run that is still going when the thread opens', async () => {
  openThread();
  api.snapshot = { activeRun: { runId: 'run-9', status: 'running' } };
  render(<Agent />);
  expect(await screen.findByText('Thinking…')).toBeTruthy();
  finish('run-9', 'All done.');
  await nextPoll();
  expect(screen.getByText('All done.')).toBeTruthy();
});

it('says why the last run failed when the thread opens', async () => {
  openThread();
  api.snapshot = {
    activeRun: {
      error: 'Not enough credits.',
      runId: 'run-9',
      status: 'failed',
    },
  };
  render(<Agent />);
  expect(await screen.findByText('Not enough credits.')).toBeTruthy();
});

it('follows the run another device started after this one failed', async () => {
  render(<Agent />);
  await say('Plan my week');
  await nextPoll();
  api.snapshot = { activeRun: { runId: 'run-b', status: 'running' } };
  await nextPoll();
  expect(screen.getByText('Thinking…')).toBeTruthy();
  finish('run-b', 'Here is the other plan.');
  await nextPoll();
  expect(screen.getByText('Here is the other plan.')).toBeTruthy();
  expect(screen.queryByText('Thinking…')).toBeNull();
});

it('accepts a reply that does not name its run', async () => {
  render(<Agent />);
  await say('Every Monday, plan my week');
  api.messages.push({
    attributes: { content: 'I will do that.', role: 'assistant' },
    id: 'direct',
  });
  finish('run-1', null);
  await nextPoll();
  expect(screen.getByText('I will do that.')).toBeTruthy();
  expect(screen.queryByText(/Open the thread on the web/)).toBeNull();
});

it('shows a reply that arrives while the thread opens', async () => {
  openThread();
  api.snapshot = { activeRun: { runId: 'run-9', status: 'running' } };
  vi.mocked(apiRequest).mockImplementation((async (
    token: string,
    endpoint: string,
  ) => {
    const result = await answer(token, endpoint);
    // The run ends right after the first of the two reads.
    if (!api.messages.some(({ id }) => id === 'reply-run-9')) {
      finish('run-9', 'All done.');
    }
    return result;
  }) as typeof apiRequest);
  render(<Agent />);
  expect(await screen.findByText('All done.')).toBeTruthy();
});

it('follows a run that replaced this one before it was ever seen', async () => {
  render(<Agent />);
  await say('Plan my week');
  api.snapshot = { activeRun: { runId: 'run-b', status: 'running' } };
  await nextPoll();
  finish('run-b', 'Here is the other plan.');
  await nextPoll();
  expect(screen.queryByText('Thinking…')).toBeNull();
});

it('waits for its own reply while an older run is still shown', async () => {
  openThread();
  finish('run-0', null);
  render(<Agent />);
  await screen.findByText('Here it is.');
  await say('Add Friday');
  api.messages.push({
    attributes: { content: 'Your weekly report.', role: 'assistant' },
    id: 'unrelated',
  });
  finish('run-0', null);
  await nextPoll();
  expect(screen.getByText('Your weekly report.')).toBeTruthy();
  expect(screen.getByText('Thinking…')).toBeTruthy();
  finish('run-1', 'Friday is in.');
  await nextPoll();
  expect(screen.getByText('Friday is in.')).toBeTruthy();
  expect(screen.queryByText('Thinking…')).toBeNull();
});

it('leaves an open thread when the computer changes the brand', async () => {
  const setParams = vi.fn();
  vi.mocked(useRouter).mockReturnValue({ ...useRouter(), setParams });
  api.threads = [{ id: 'thread', attributes: { title: 'Padel club' } }];
  const home = render(<Agent />);
  fireEvent.click(await screen.findByText('Padel club'));
  home.unmount();
  openThread();
  vi.mocked(useLocalSearchParams).mockReturnValue(setParams.mock.lastCall?.[0]);
  const thread = render(<Agent />);
  expect(await screen.findByText('Here it is.')).toBeTruthy();
  thread.unmount();

  vi.mocked(useWorkspace).mockReturnValue({ ...useWorkspace(), visit: 1 });
  render(<Agent />);
  expect(await screen.findByText('Padel club')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Threads' })).toBeNull();
  expect(screen.queryByText('Here it is.')).toBeNull();
});

it('keeps the message local if the user declines AI sharing', () => {
  render(<Agent />);
  fireEvent.change(screen.getByLabelText('Message Agent'), {
    target: { value: 'My private draft' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  const cancel = vi
    .mocked(Alert.alert)
    .mock.calls.at(-1)?.[2]
    ?.find((button) => button.style === 'cancel');
  expect(cancel).toBeDefined();
  cancel?.onPress?.();
  expect(api.turns).toHaveLength(0);
  expect(screen.getByDisplayValue('My private draft')).toBeTruthy();
});

it('fills the draft from a suggestion that shows its output, and sends nothing', async () => {
  const { container } = render(<Agent />);
  expect(await screen.findByText('What do you want to make?')).toBeTruthy();
  const cards = container.querySelectorAll('img');
  expect(cards).toHaveLength(4);
  for (const card of cards) {
    expect(card.getAttribute('src')).toMatch(
      /assets\/images\/presets\/.+\.webp$/,
    );
  }
  fireEvent.click(screen.getByRole('button', { name: 'YouTube thumbnail' }));
  expect(
    screen.getByLabelText('Message Agent').getAttribute('value'),
  ).toContain('YouTube thumbnail');
  expect(api.turns).toHaveLength(0);
});

it('reopens a thread with its messages and answers in it without naming a brand', async () => {
  openThread();
  render(<Agent />);
  expect(await screen.findByText('Here it is.')).toBeTruthy();
  expect(screen.getByText('Padel club')).toBeTruthy();
  expect(screen.queryByText('internal')).toBeNull();
  expect(screen.queryByText('What do you want to make?')).toBeNull();
  await say('Add Friday');
  expect(api.turns).toEqual([
    {
      body: { clientRequestId: expect.any(String), content: 'Add Friday' },
      endpoint: 'agent/threads/thread/turns',
    },
  ]);
});

it('asks for AI sharing once, not again in the next thread', async () => {
  const { rerender } = render(<Agent />);
  await say('Plan my week');
  vi.mocked(useLocalSearchParams).mockReturnValue({ fresh: '1' });
  rerender(<Agent />);
  expect(screen.queryByText('Plan my week')).toBeNull();
  await say('Plan my month');
  expect(api.turns).toHaveLength(2);
  expect(Alert.alert).toHaveBeenCalledTimes(1);
});

it('does not send into a thread whose messages failed to load', async () => {
  openThread();
  api.failures.set('messages', 'Offline');
  render(<Agent />);
  expect(await screen.findByText('Offline')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Message Agent'), {
    target: { value: 'Add Friday' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  allowSharing();
  expect(api.turns).toHaveLength(0);
  api.failures.clear();
  fireEvent.click(screen.getByText('Retry'));
  expect(await screen.findByText('Here it is.')).toBeTruthy();
});

it('opens a past thread from the home and goes back to it', async () => {
  const setParams = vi.fn();
  vi.mocked(useRouter).mockReturnValue({ ...useRouter(), setParams });
  api.threads = [{ id: 'old', attributes: { title: 'Padel club' } }];
  const home = render(<Agent />);
  fireEvent.click(await screen.findByText('Padel club'));
  expect(setParams).toHaveBeenLastCalledWith(
    expect.objectContaining({ thread: 'old', title: 'Padel club' }),
  );
  home.unmount();
  vi.mocked(useLocalSearchParams).mockReturnValue({ thread: 'old' });
  render(<Agent />);
  fireEvent.click(screen.getByRole('button', { name: 'Threads' }));
  expect(setParams).toHaveBeenLastCalledWith(
    expect.objectContaining({ thread: '', title: '' }),
  );
});
